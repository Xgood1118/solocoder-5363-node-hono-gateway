import { createMiddleware } from 'hono/factory';
import { Context } from 'hono';
import { RouteManager } from '../routes/manager';
import { jsonError, getRequestId } from '../utils/response';

export function circuitBreakerMiddleware(routeManager: RouteManager) {
  return createMiddleware(async (ctx: Context, next) => {
    const path = ctx.req.path;
    const method = ctx.req.method;

    const route = routeManager.match(path, method);
    if (!route || !route.circuitBreaker) {
      await next();
      return;
    }

    const result = route.circuitBreaker.canProceed();
    ctx.set('circuitBreakerState', result.state);

    if (!result.allowed) {
      routeManager.recordCircuitBreakerTripped(route.config.path);
      return jsonError(
        ctx,
        503,
        'CIRCUIT_BREAKER_OPEN',
        `Service is currently unavailable due to high failure rate. Circuit breaker is ${result.state}.`,
        getRequestId(ctx)
      );
    }

    await next();
  });
}
