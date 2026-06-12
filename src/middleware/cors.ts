import { createMiddleware } from 'hono/factory';
import { Context } from 'hono';
import { CorsConfig } from '../types';

function toArray(value: string | string[] | undefined): string[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

export function corsMiddleware(globalCors?: CorsConfig, routeCors?: CorsConfig) {
  const config = { ...globalCors, ...routeCors };

  return createMiddleware(async (ctx: Context, next) => {
    const origin = ctx.req.header('Origin') || '';
    const allowedOrigins = toArray(config.allowed_origins);
    const allowedMethods = toArray(config.allowed_methods || ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS']);
    const allowedHeaders = toArray(config.allowed_headers || ['*']);
    const exposeHeaders = toArray(config.expose_headers);
    const allowCredentials = config.allow_credentials ?? false;

    if (allowedOrigins.length === 0 || allowedOrigins.includes('*')) {
      ctx.header('Access-Control-Allow-Origin', '*');
    } else if (allowedOrigins.includes(origin)) {
      ctx.header('Access-Control-Allow-Origin', origin);
      ctx.header('Vary', 'Origin');
    } else if (origin) {
      ctx.header('Access-Control-Allow-Origin', allowedOrigins[0]);
      ctx.header('Vary', 'Origin');
    }

    if (allowCredentials) {
      ctx.header('Access-Control-Allow-Credentials', 'true');
    }

    if (exposeHeaders.length > 0) {
      ctx.header('Access-Control-Expose-Headers', exposeHeaders.join(', '));
    }

    if (ctx.req.method === 'OPTIONS') {
      ctx.header('Access-Control-Allow-Methods', allowedMethods.join(', '));
      ctx.header('Access-Control-Allow-Headers', allowedHeaders.join(', '));
      ctx.header('Access-Control-Max-Age', '86400');
      return ctx.body(null as any, 204);
    }

    await next();
  });
}
