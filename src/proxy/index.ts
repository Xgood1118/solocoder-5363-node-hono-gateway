import { ManagedRoute, RouteManager } from '../routes/manager';
import { Context } from 'hono';

const HOP_BY_HOP_HEADERS = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
];

const DEFAULT_RETRY_ON = [502, 503, 504];
const DEFAULT_TIMEOUTS = {
  connect_timeout_ms: 5000,
  read_timeout_ms: 30000,
  write_timeout_ms: 30000,
};

export interface ProxyResult {
  response: Response;
  target: string;
  duration_ms: number;
  retries: number;
}

export function buildRequestHeaders(
  ctx: Context,
  clientIp: string
): Record<string, string> {
  const headers: Record<string, string> = {};
  const rawHeaders = ctx.req.raw.headers;

  rawHeaders.forEach((value, key) => {
    if (!HOP_BY_HOP_HEADERS.includes(key.toLowerCase())) {
      headers[key] = value;
    }
  });

  const existingXff = ctx.req.header('X-Forwarded-For');
  if (existingXff) {
    headers['X-Forwarded-For'] = `${existingXff}, ${clientIp}`;
  } else {
    headers['X-Forwarded-For'] = clientIp;
  }

  headers['X-Real-IP'] = clientIp;

  return headers;
}

export function buildResponseHeaders(
  response: Response,
  existingHeaders?: Record<string, string>
): Record<string, string> {
  const headers: Record<string, string> = existingHeaders || {};

  response.headers.forEach((value, key) => {
    if (!HOP_BY_HOP_HEADERS.includes(key.toLowerCase())) {
      headers[key] = value;
    }
  });

  return headers;
}

export function rewritePath(requestPath: string, route: ManagedRoute): string {
  if (!route.config.rewrite) {
    return requestPath;
  }

  const prefix = route.config.path;
  if (requestPath.startsWith(prefix)) {
    return route.config.rewrite + requestPath.slice(prefix.length);
  }

  return requestPath;
}

export function getClientIp(ctx: Context): string {
  const xff = ctx.req.header('X-Forwarded-For');
  if (xff) {
    return xff.split(',')[0].trim();
  }

  const xRealIp = ctx.req.header('X-Real-IP');
  if (xRealIp) {
    return xRealIp;
  }

  const raw = ctx.req.raw as any;
  const conn = raw.socket || raw.connection;
  if (conn?.remoteAddress) {
    return conn.remoteAddress;
  }

  return '127.0.0.1';
}

export async function proxyRequest(
  ctx: Context,
  route: ManagedRoute,
  routeManager: RouteManager,
  clientIp: string
): Promise<ProxyResult> {
  const startTime = Date.now();
  const requestPath = ctx.req.path;
  const rewrittenPath = rewritePath(requestPath, route);

  const maxRetries = route.config.retry?.max_retries || 1;
  const retryOn = route.config.retry?.retry_on || DEFAULT_RETRY_ON;

  const targets = Array.isArray(route.config.target)
    ? [...route.config.target]
    : [route.config.target];

  const url = new URL(ctx.req.url);
  const queryString = url.search;

  let requestBody: ArrayBuffer | undefined;
  if (!['GET', 'HEAD'].includes(ctx.req.method)) {
    requestBody = await ctx.req.raw.clone().arrayBuffer();
  }

  let lastError: Error | null = null;
  let lastResponse: Response | null = null;
  let lastTarget = '';
  let retries = 0;
  let timedOut = false;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    retries = attempt;
    const targetIndex = attempt % targets.length;
    const target = targets[targetIndex];
    lastTarget = target;

    const fullUrl = target + rewrittenPath + queryString;

    const connectTimeout = route.config.timeout?.connect_timeout_ms || DEFAULT_TIMEOUTS.connect_timeout_ms;
    const readTimeout = route.config.timeout?.read_timeout_ms || DEFAULT_TIMEOUTS.read_timeout_ms;
    const totalTimeout = connectTimeout + readTimeout;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), totalTimeout);

    try {
      const requestHeaders = buildRequestHeaders(ctx, clientIp);

      const response = await fetch(fullUrl, {
        method: ctx.req.method,
        headers: requestHeaders,
        body: requestBody,
        signal: controller.signal,
        redirect: 'manual',
      });

      clearTimeout(timeoutId);
      lastResponse = response;
      timedOut = false;

      if (!retryOn.includes(response.status)) {
        return {
          response,
          target: lastTarget,
          duration_ms: Date.now() - startTime,
          retries,
        };
      }
    } catch (error: any) {
      clearTimeout(timeoutId);
      lastError = error;

      if (error.name === 'AbortError') {
        timedOut = true;
        lastError = new GatewayTimeoutError(`Request to ${target} timed out after ${totalTimeout}ms`);
        if (attempt === maxRetries - 1) {
          throw lastError;
        }
        continue;
      }
    }
  }

  if (lastResponse) {
    return {
      response: lastResponse,
      target: lastTarget,
      duration_ms: Date.now() - startTime,
      retries,
    };
  }

  throw lastError || new Error('All targets failed');
}

export class GatewayTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GatewayTimeoutError';
  }
}
