import { v4 as uuidv4 } from 'uuid';
import { Context } from 'hono';
import { ErrorResponse } from '../types';

export function createErrorResponse(
  error: string,
  message: string,
  requestId?: string
): ErrorResponse {
  return {
    error,
    message,
    request_id: requestId || uuidv4(),
  };
}

export function jsonError(
  ctx: Context,
  status: number,
  error: string,
  message: string,
  requestId?: string
): Response {
  const response = createErrorResponse(error, message, requestId);
  return ctx.json(response, status as any);
}

export function getRequestId(ctx: Context): string {
  const existing = ctx.get('requestId') as string;
  if (existing) return existing;
  const newId = uuidv4();
  ctx.set('requestId', newId);
  return newId;
}
