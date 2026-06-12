import { Hono, Context } from 'hono';
import { RouteManager } from '../routes/manager';
import { AlertManager, HealthManager } from '../alerts/manager';
import { GatewayConfig } from '../types';
import { loadConfig } from '../config/loader';
import { logInfo, logError } from '../utils/logger';
import { getRequestId, jsonError } from '../utils/response';

export interface AdminDeps {
  routeManager: RouteManager;
  alertManager: AlertManager;
  healthManager: HealthManager;
  configPath: string;
  currentConfig: GatewayConfig;
  onConfigReload?: (newConfig: GatewayConfig) => void;
}

function maskTarget(target: string | string[]): string {
  const t = Array.isArray(target) ? target[0] : target;
  try {
    const url = new URL(t);
    return `${url.protocol}//***:${url.port}`;
  } catch {
    return '***';
  }
}

export function createAdminRouter(deps: AdminDeps): Hono {
  const router = new Hono();

  router.get('/routes', (ctx: Context) => {
    const routes = deps.routeManager.getAllRoutes().map(r => ({
      path: r.config.path,
      target: maskTarget(r.config.target),
      methods: r.config.methods,
      has_rate_limit: !!r.config.rate_limit,
      has_circuit_breaker: !!r.config.circuit_breaker,
      rewrite: r.config.rewrite,
    }));

    return ctx.json({
      count: routes.length,
      routes,
    });
  });

  router.post('/routes/reload', async (ctx: Context) => {
    const requestId = getRequestId(ctx);

    try {
      const newConfig = loadConfig(deps.configPath);
      deps.routeManager.loadConfig(newConfig);

      if (deps.onConfigReload) {
        deps.onConfigReload(newConfig);
      }

      if (newConfig.webhook_url) {
        try {
          await fetch(newConfig.webhook_url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              event: 'config_reloaded',
              timestamp: new Date().toISOString(),
              route_count: newConfig.routes.length,
              request_id: requestId,
            }),
          });
          logInfo('Config reload webhook sent', { url: newConfig.webhook_url });
        } catch (e: any) {
          logError('Failed to send config reload webhook', {
            url: newConfig.webhook_url,
            error: e.message,
          });
        }
      }

      logInfo('Config reloaded successfully', {
        route_count: newConfig.routes.length,
        request_id: requestId,
      });

      return ctx.json({
        success: true,
        message: 'Configuration reloaded successfully',
        route_count: newConfig.routes.length,
        request_id: requestId,
      });
    } catch (e: any) {
      logError('Config reload failed', { error: e.message, request_id: requestId });
      return jsonError(ctx, 500, 'CONFIG_RELOAD_FAILED', e.message, requestId);
    }
  });

  router.get('/stats', (ctx: Context) => {
    const stats = deps.routeManager.getAllRoutes().map(r => ({
      path: r.config.path,
      target: maskTarget(r.config.target),
      requests: r.stats.requests,
      rate_limited: r.stats.rateLimited,
      circuit_breaker_tripped: r.stats.circuitBreakerTripped,
      success_count: r.stats.successCount,
      failure_count: r.stats.failureCount,
      last_60s_success: r.stats.last60sSuccess,
      last_60s_failure: r.stats.last60sFailure,
      active_connections: r.stats.activeConnections,
      circuit_breaker_state: r.circuitBreaker?.getState() || 'closed',
    }));

    const totalRequests = stats.reduce((sum, s) => sum + s.requests, 0);
    const totalActiveConnections = stats.reduce((sum, s) => sum + s.active_connections, 0);

    return ctx.json({
      total_requests: totalRequests,
      total_active_connections: totalActiveConnections,
      routes: stats,
    });
  });

  router.get('/alerts', (ctx: Context) => {
    const alerts = deps.alertManager.getAlerts();
    return ctx.json({
      count: alerts.length,
      alerts,
    });
  });

  router.get('/metrics', (ctx: Context) => {
    const lines: string[] = [];
    const routes = deps.routeManager.getAllRoutes();

    lines.push('# HELP requests_total Total number of requests');
    lines.push('# TYPE requests_total counter');
    routes.forEach(r => {
      const methodStatusCounts = r.stats.methodStatusCounts;
      Object.keys(methodStatusCounts).forEach(method => {
        const statusCounts = methodStatusCounts[method];
        Object.entries(statusCounts).forEach(([status, count]) => {
          lines.push(`requests_total{path="${r.config.path}",method="${method}",status="${status}"} ${count}`);
        });
      });
    });

    lines.push('');
    lines.push('# HELP request_duration_seconds Request duration in seconds');
    lines.push('# TYPE request_duration_seconds histogram');
    const buckets = ['0.1', '0.5', '1', '5', '+Inf'];
    routes.forEach(r => {
      const methodDurationBuckets = r.stats.methodDurationBuckets;
      const methodTotalDurationMs = r.stats.methodTotalDurationMs;
      const methodRequests = r.stats.methodRequests;

      Object.keys(methodDurationBuckets).forEach(method => {
        let cumulativeCount = 0;
        const methodBuckets = methodDurationBuckets[method];
        buckets.forEach(bucket => {
          cumulativeCount += methodBuckets[bucket] || 0;
          lines.push(`request_duration_seconds_bucket{path="${r.config.path}",method="${method}",le="${bucket}"} ${cumulativeCount}`);
        });
        const sumSeconds = ((methodTotalDurationMs[method] || 0) / 1000).toFixed(6);
        lines.push(`request_duration_seconds_sum{path="${r.config.path}",method="${method}"} ${sumSeconds}`);
        lines.push(`request_duration_seconds_count{path="${r.config.path}",method="${method}"} ${methodRequests[method] || 0}`);
      });
    });

    lines.push('');
    lines.push('# HELP circuit_breaker_state Circuit breaker state (0=closed, 1=half-open, 2=open)');
    lines.push('# TYPE circuit_breaker_state gauge');
    routes.forEach(r => {
      const state = r.circuitBreaker?.getState() || 'closed';
      const stateValue = state === 'closed' ? 0 : state === 'half-open' ? 1 : 2;
      lines.push(`circuit_breaker_state{path="${r.config.path}"} ${stateValue}`);
    });

    lines.push('');
    lines.push('# HELP rate_limit_rejections_total Total number of rate limit rejections');
    lines.push('# TYPE rate_limit_rejections_total counter');
    routes.forEach(r => {
      lines.push(`rate_limit_rejections_total{path="${r.config.path}"} ${r.stats.rateLimited}`);
    });

    lines.push('');
    lines.push('# HELP active_connections Current number of active connections');
    lines.push('# TYPE active_connections gauge');
    const totalActive = routes.reduce((sum, r) => sum + r.stats.activeConnections, 0);
    lines.push(`active_connections ${totalActive}`);

    ctx.header('Content-Type', 'text/plain; version=0.0.4');
    return ctx.body(lines.join('\n') + '\n');
  });

  return router;
}
