import { createMiddleware } from 'hono/factory';
import { Context } from 'hono';
import { RouteManager } from '../routes/manager';
import { getRateLimitKey } from '../rate-limiter';
import { jsonError, getRequestId } from '../utils/response';
import { getClientIp } from '../proxy';

export function rateLimitMiddleware(routeManager: RouteManager) {
  return createMiddleware(async (ctx: Context, next) => {
    const path = ctx.req.path;
    const method = ctx.req.method;

    const route = routeManager.match(path, method);
    if (!route || !route.rateLimiter) {
      await next();
      return;
    }

    const clientIp = getClientIp(ctx);
    const headersObj: Record<string, string | string[] | undefined> = {};
    ctx.req.raw.headers.forEach((v, k) => {
      headersObj[k] = v;
    });

    const key = getRateLimitKey(route.config.rate_limit?.per, clientIp, headersObj);
    const result = route.rateLimiter.tryAcquire(key);

    ctx.set('rateLimitRemaining', result.remaining);
    ctx.set('rateLimitReset', result.resetTime);

    if (!result.allowed) {
      routeManager.recordRateLimited(route.config.path);
      return jsonError(
        ctx,
        429,
        'RATE_LIMIT_EXCEEDED',
        `Rate limit exceeded. Try again in ${Math.ceil(result.resetTime - Date.now() / 1000)} seconds.`,
        getRequestId(ctx)
      );
    }

    await next();
  });
}
