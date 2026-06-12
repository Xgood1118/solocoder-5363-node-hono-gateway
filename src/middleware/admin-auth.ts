import { createMiddleware } from 'hono/factory';
import { Context } from 'hono';
import { jsonError, getRequestId } from '../utils/response';

export function adminAuthMiddleware(adminToken: string) {
  return createMiddleware(async (ctx: Context, next) => {
    const path = ctx.req.path;

    if (!path.startsWith('/admin/')) {
      await next();
      return;
    }

    const token = ctx.req.header('X-Admin-Token');

    if (!token || token !== adminToken) {
      return jsonError(
        ctx,
        401,
        'UNAUTHORIZED',
        'Invalid or missing X-Admin-Token header.',
        getRequestId(ctx)
      );
    }

    await next();
  });
}
