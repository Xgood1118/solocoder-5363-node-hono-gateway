import { createMiddleware } from 'hono/factory';
import { Context } from 'hono';
import { logAccess } from '../utils/logger';
import { getClientIp } from '../proxy';
import { getRequestId } from '../utils/response';

export function accessLogMiddleware() {
  return createMiddleware(async (ctx: Context, next) => {
    const startTime = Date.now();
    const requestId = getRequestId(ctx);
    const clientIp = getClientIp(ctx);
    const xff = ctx.req.header('X-Forwarded-For') || '';
    const userAgent = ctx.req.header('User-Agent') || '';
    const method = ctx.req.method;
    const path = ctx.req.path;

    ctx.set('requestStartTime', startTime);

    await next();

    const target = ctx.get('target') as string || '';
    const status = ctx.res.status;
    const durationMs = Date.now() - startTime;

    logAccess({
      timestamp: new Date().toISOString(),
      level: 'info',
      method,
      path,
      target,
      status,
      duration_ms: durationMs,
      client_ip: clientIp,
      x_forwarded_for: xff,
      user_agent: userAgent,
      request_id: requestId,
    });
  });
}
