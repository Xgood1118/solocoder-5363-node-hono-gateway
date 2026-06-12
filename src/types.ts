export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH' | 'HEAD' | 'OPTIONS';

export type RateLimitPer = 'global' | 'ip' | string;

export interface RateLimitConfig {
  rps: number;
  burst: number;
  per?: RateLimitPer;
}

export interface CircuitBreakerConfig {
  failure_threshold: number;
  open_duration_ms: number;
}

export interface TimeoutConfig {
  connect_timeout_ms?: number;
  read_timeout_ms?: number;
  write_timeout_ms?: number;
}

export interface RetryConfig {
  max_retries?: number;
  retry_on?: number[];
}

export interface CorsConfig {
  allowed_origins?: string[] | string;
  allowed_methods?: string[] | string;
  allowed_headers?: string[] | string;
  expose_headers?: string[] | string;
  allow_credentials?: boolean;
}

export interface RouteConfig {
  path: string;
  target: string | string[];
  methods: HttpMethod[];
  rate_limit?: RateLimitConfig;
  circuit_breaker?: CircuitBreakerConfig;
  timeout?: TimeoutConfig;
  retry?: RetryConfig;
  rewrite?: string;
  cors?: CorsConfig;
}

export interface GatewayConfig {
  webhook_url?: string;
  cors?: CorsConfig;
  routes: RouteConfig[];
}

export type CircuitBreakerState = 'closed' | 'open' | 'half-open';

export interface CircuitBreakerStatus {
  state: CircuitBreakerState;
  failureCount: number;
  openUntil: number;
  halfOpenRequestSent: boolean;
}

export interface RouteStats {
  path: string;
  requests: number;
  rateLimited: number;
  circuitBreakerTripped: number;
  successCount: number;
  failureCount: number;
  last60sSuccess: number;
  last60sFailure: number;
  activeConnections: number;
  totalDurationMs: number;
  statusCounts: Record<string, number>;
  durationBuckets: Record<string, number>;
  methodRequests: Record<string, number>;
  methodStatusCounts: Record<string, Record<string, number>>;
  methodDurationBuckets: Record<string, Record<string, number>>;
  methodTotalDurationMs: Record<string, number>;
}

export interface Alert {
  id: string;
  timestamp: number;
  target: string;
  successCount: number;
  failureCount: number;
  errorRate: number;
  circuitBreakerState: CircuitBreakerState;
  message: string;
}

export interface TokenBucket {
  tokens: number;
  lastRefill: number;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface AccessLog {
  timestamp: string;
  level: 'info';
  method: string;
  path: string;
  target: string;
  status: number;
  duration_ms: number;
  client_ip: string;
  x_forwarded_for: string;
  user_agent: string;
  request_id: string;
}

export interface ErrorResponse {
  error: string;
  message: string;
  request_id: string;
}
