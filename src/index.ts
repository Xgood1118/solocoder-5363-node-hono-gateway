import { Hono, Context } from 'hono';
import { v4 as uuidv4 } from 'uuid';
import { parseArgs, loadConfig } from './config/loader';
import { RouteManager, ManagedRoute } from './routes/manager';
import { AlertManager, HealthManager } from './alerts/manager';
import { createAdminRouter } from './admin';
import { rateLimitMiddleware } from './middleware/rate-limit';
import { circuitBreakerMiddleware } from './middleware/circuit-breaker';
import { accessLogMiddleware } from './middleware/access-log';
import { corsMiddleware } from './middleware/cors';
import { adminAuthMiddleware } from './middleware/admin-auth';
import { proxyRequest, buildResponseHeaders, getClientIp, getDirectClientIp, GatewayTimeoutError } from './proxy';
import { isFailureStatus } from './circuit-breaker';
import { setLogLevel, logInfo, logError } from './utils/logger';
import { jsonError, getRequestId } from './utils/response';
import { GatewayConfig } from './types';

const VERSION = '1.0.0';

function generateAdminToken(): string {
  return uuidv4().replace(/-/g, '');
}

async function main() {
  const { configPath } = parseArgs();

  let config: GatewayConfig;
  try {
    config = loadConfig(configPath);
  } catch (e: any) {
    console.error(`Failed to load config: ${e.message}`);
    process.exit(1);
  }

  if (process.env.LOG_LEVEL) {
    setLogLevel(process.env.LOG_LEVEL);
  }

  let adminToken = process.env.ADMIN_TOKEN;
  if (!adminToken) {
    adminToken = generateAdminToken();
    logInfo('Generated random admin token', { admin_token: adminToken });
  }

  const routeManager = new RouteManager();
  const alertManager = new AlertManager();
  const healthManager = new HealthManager(VERSION);

  routeManager.loadConfig(config, (path: string) => {
    const route = routeManager.getRoute(path);
    if (route) {
      const target = Array.isArray(route.config.target) ? route.config.target[0] : route.config.target;
      logInfo('Circuit breaker tripped', { path, target });
    }
  });

  const app = new Hono();

  app.use('*', accessLogMiddleware());
  app.use('*', corsMiddleware(config.cors));
  app.use('/admin/*', adminAuthMiddleware(adminToken));

  app.get('/health', (ctx: Context) => {
    return ctx.json(healthManager.getHealth());
  });

  const adminRouter = createAdminRouter({
    routeManager,
    alertManager,
    healthManager,
    configPath,
    currentConfig: config,
    onConfigReload: (newConfig: GatewayConfig) => {
      config = newConfig;
    },
  });
  app.route('/admin', adminRouter);

  app.use('*', rateLimitMiddleware(routeManager));
  app.use('*', circuitBreakerMiddleware(routeManager));

  app.all('*', async (ctx: Context) => {
    const path = ctx.req.path;
    const method = ctx.req.method;
    const requestId = getRequestId(ctx);

    if (path.startsWith('/admin/') || path === '/health') {
      return;
    }

    const route = routeManager.match(path, method);
    if (!route) {
      return jsonError(
        ctx,
        404,
        'ROUTE_NOT_FOUND',
        `No route found for ${method} ${path}`,
        requestId
      );
    }

    const originatingClientIp = getClientIp(ctx);
    const directClientIp = getDirectClientIp(ctx);
    const target = Array.isArray(route.config.target) ? route.config.target[0] : route.config.target;

    ctx.set('target', target);
    routeManager.incrementActiveConnection(route.config.path);

    try {
      if (route.config.cors) {
        const corsHandler = corsMiddleware(undefined, route.config.cors);
        const result = await corsHandler(ctx, async () => {});
        if (result && ctx.res.status === 204) {
          return result;
        }
      }

      const proxyResult = await proxyRequest(ctx, route, routeManager, directClientIp, originatingClientIp);

      routeManager.recordRequest(
        route.config.path,
        !isFailureStatus(proxyResult.response.status),
        proxyResult.response.status,
        proxyResult.duration_ms,
        method
      );

      if (route.circuitBreaker) {
        if (isFailureStatus(proxyResult.response.status)) {
          route.circuitBreaker.recordFailure();
        } else {
          route.circuitBreaker.recordSuccess();
        }
      }

      const cbState = route.circuitBreaker?.getState() || 'closed';
      alertManager.checkAndAlert(route.config.path, target, routeManager, cbState);

      const responseHeaders = buildResponseHeaders(proxyResult.response);

      const rateLimitRemaining = ctx.get('rateLimitRemaining') as number;
      const rateLimitReset = ctx.get('rateLimitReset') as number;
      if (rateLimitRemaining !== undefined) {
        responseHeaders['X-RateLimit-Remaining'] = String(rateLimitRemaining);
      }
      if (rateLimitReset !== undefined) {
        responseHeaders['X-RateLimit-Reset'] = String(rateLimitReset);
      }
      if (route.config.rate_limit) {
        responseHeaders['X-RateLimit-Limit'] = String(route.config.rate_limit.rps);
      }

      responseHeaders['X-Request-Id'] = requestId;

      const body = await proxyResult.response.arrayBuffer();
      return ctx.body(body as any, proxyResult.response.status as any, responseHeaders);
    } catch (e: any) {
      const isTimeout = e instanceof GatewayTimeoutError;
      const statusCode = isTimeout ? 504 : 502;

      routeManager.recordRequest(route.config.path, false, statusCode, undefined, method);

      if (route.circuitBreaker) {
        route.circuitBreaker.recordFailure();
      }

      const cbState = route.circuitBreaker?.getState() || 'closed';
      alertManager.checkAndAlert(route.config.path, target, routeManager, cbState);

      if (isTimeout) {
        return jsonError(ctx, 504, 'GATEWAY_TIMEOUT', e.message, requestId);
      }

      logError('Proxy error', {
        path,
        target,
        error: e.message,
        request_id: requestId,
      });

      return jsonError(
        ctx,
        502,
        'BAD_GATEWAY',
        `Failed to proxy request to upstream: ${e.message}`,
        requestId
      );
    } finally {
      routeManager.decrementActiveConnection(route.config.path);
    }
  });

  app.onError((err: Error, ctx: Context) => {
    const requestId = getRequestId(ctx);
    logError('Unhandled error', { error: err.message, stack: err.stack, request_id: requestId });
    return jsonError(ctx, 500, 'INTERNAL_ERROR', 'An unexpected error occurred', requestId);
  });

  app.notFound((ctx: Context) => {
    const requestId = getRequestId(ctx);
    return jsonError(
      ctx,
      404,
      'NOT_FOUND',
      `The requested resource ${ctx.req.method} ${ctx.req.path} was not found`,
      requestId
    );
  });

  setInterval(() => {
    routeManager.cleanupOldTimestamps();
    routeManager.getAllRoutes().forEach(route => {
      route.rateLimiter?.cleanup();
    });
  }, 60000);

  const port = 8200;
  logInfo('API Gateway starting', {
    version: VERSION,
    route_count: config.routes.length,
    port,
  });

  console.log(`\n🚀 API Gateway started on port ${port}`);
  console.log(`📊 Loaded ${config.routes.length} routes:`);
  config.routes.forEach(r => {
    const targetStr = Array.isArray(r.target) ? r.target.join(', ') : r.target;
    console.log(`   ${r.methods.join(', ').padEnd(20)} ${r.path.padEnd(25)} -> ${targetStr}`);
  });
  console.log(`\n🔧 Admin token: ${adminToken}`);
  console.log(`📍 Health check: http://localhost:${port}/health`);
  console.log(`📍 Admin routes: http://localhost:${port}/admin/routes (X-Admin-Token: ${adminToken})\n`);

  await import('@hono/node-server').then(({ serve }) => {
    serve({
      fetch: app.fetch,
      port,
    });
  });
}

main().catch(e => {
  console.error('Failed to start gateway:', e);
  process.exit(1);
});
