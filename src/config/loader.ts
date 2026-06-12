import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'js-yaml';
import { GatewayConfig, HttpMethod, RouteConfig } from '../types';

export function parseArgs(): { configPath: string } {
  const args = process.argv.slice(2);
  let configPath = './config/routes.yaml';

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--config' && i + 1 < args.length) {
      configPath = args[i + 1];
      break;
    }
  }

  return { configPath };
}

export function loadConfig(configPath: string): GatewayConfig {
  const absolutePath = path.resolve(configPath);

  if (!fs.existsSync(absolutePath)) {
    throw new Error(`Config file not found: ${absolutePath}`);
  }

  const content = fs.readFileSync(absolutePath, 'utf-8');
  let config: GatewayConfig;

  if (absolutePath.endsWith('.yaml') || absolutePath.endsWith('.yml')) {
    config = yaml.load(content) as GatewayConfig;
  } else if (absolutePath.endsWith('.json')) {
    config = JSON.parse(content) as GatewayConfig;
  } else {
    throw new Error('Unsupported config file format. Use .yaml, .yml, or .json');
  }

  validateConfig(config);
  return config;
}

const VALID_METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'];

export function validateConfig(config: GatewayConfig): void {
  if (!config || typeof config !== 'object') {
    throw new Error('Config must be an object');
  }

  if (!Array.isArray(config.routes)) {
    throw new Error('Config.routes must be an array');
  }

  if (config.routes.length === 0) {
    throw new Error('Config.routes must not be empty');
  }

  config.routes.forEach((route: RouteConfig, index: number) => {
    validateRoute(route, index);
  });
}

function validateRoute(route: RouteConfig, index: number): void {
  const prefix = `Route[${index}]`;

  if (!route.path || typeof route.path !== 'string') {
    throw new Error(`${prefix}.path must be a non-empty string`);
  }

  if (!route.path.startsWith('/')) {
    throw new Error(`${prefix}.path must start with '/'`);
  }

  if (!route.target) {
    throw new Error(`${prefix}.target is required`);
  }

  if (typeof route.target !== 'string' && !Array.isArray(route.target)) {
    throw new Error(`${prefix}.target must be a string or array of strings`);
  }

  if (Array.isArray(route.target)) {
    route.target.forEach((t, i) => {
      if (typeof t !== 'string' || !t.startsWith('http')) {
        throw new Error(`${prefix}.target[${i}] must be a valid HTTP URL`);
      }
    });
  } else {
    if (!route.target.startsWith('http')) {
      throw new Error(`${prefix}.target must be a valid HTTP URL`);
    }
  }

  if (!Array.isArray(route.methods) || route.methods.length === 0) {
    throw new Error(`${prefix}.methods must be a non-empty array`);
  }

  route.methods.forEach((method, i) => {
    if (!VALID_METHODS.includes(method)) {
      throw new Error(`${prefix}.methods[${i}] '${method}' is not a valid HTTP method`);
    }
  });

  if (route.rate_limit) {
    validateRateLimit(route.rate_limit, prefix);
  }

  if (route.circuit_breaker) {
    validateCircuitBreaker(route.circuit_breaker, prefix);
  }

  if (route.timeout) {
    validateTimeout(route.timeout, prefix);
  }

  if (route.retry) {
    validateRetry(route.retry, prefix);
  }

  if (route.rewrite !== undefined && typeof route.rewrite !== 'string') {
    throw new Error(`${prefix}.rewrite must be a string`);
  }
}

function validateRateLimit(rl: any, prefix: string): void {
  if (typeof rl.rps !== 'number' || rl.rps <= 0) {
    throw new Error(`${prefix}.rate_limit.rps must be a positive number`);
  }

  if (typeof rl.burst !== 'number' || rl.burst <= 0) {
    throw new Error(`${prefix}.rate_limit.burst must be a positive number`);
  }

  if (rl.per !== undefined) {
    if (typeof rl.per !== 'string') {
      throw new Error(`${prefix}.rate_limit.per must be a string`);
    }
    if (rl.per !== 'global' && rl.per !== 'ip' && !rl.per.startsWith('header:')) {
      throw new Error(`${prefix}.rate_limit.per must be 'global', 'ip', or 'header:X-Header-Name'`);
    }
  }
}

function validateCircuitBreaker(cb: any, prefix: string): void {
  if (typeof cb.failure_threshold !== 'number' || cb.failure_threshold <= 0) {
    throw new Error(`${prefix}.circuit_breaker.failure_threshold must be a positive number`);
  }

  if (typeof cb.open_duration_ms !== 'number' || cb.open_duration_ms <= 0) {
    throw new Error(`${prefix}.circuit_breaker.open_duration_ms must be a positive number`);
  }
}

function validateTimeout(to: any, prefix: string): void {
  const fields = ['connect_timeout_ms', 'read_timeout_ms', 'write_timeout_ms'];
  fields.forEach(field => {
    if (to[field] !== undefined && (typeof to[field] !== 'number' || to[field] <= 0)) {
      throw new Error(`${prefix}.timeout.${field} must be a positive number`);
    }
  });
}

function validateRetry(retry: any, prefix: string): void {
  if (retry.max_retries !== undefined && (typeof retry.max_retries !== 'number' || retry.max_retries < 1)) {
    throw new Error(`${prefix}.retry.max_retries must be >= 1`);
  }

  if (retry.retry_on !== undefined) {
    if (!Array.isArray(retry.retry_on)) {
      throw new Error(`${prefix}.retry.retry_on must be an array`);
    }
    retry.retry_on.forEach((code: any, i: number) => {
      if (typeof code !== 'number' || code < 500 || code >= 600) {
        throw new Error(`${prefix}.retry.retry_on[${i}] must be a 5xx status code`);
      }
    });
  }
}
