import { LogLevel, AccessLog } from '../types';

const LOG_LEVELS: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

let currentLevel: LogLevel = 'info';

export function setLogLevel(level: string): void {
  const lower = level.toLowerCase() as LogLevel;
  if (LOG_LEVELS[lower] !== undefined) {
    currentLevel = lower;
  }
}

export function shouldLog(level: LogLevel): boolean {
  return LOG_LEVELS[level] >= LOG_LEVELS[currentLevel];
}

export function logDebug(message: string, data?: Record<string, any>): void {
  if (!shouldLog('debug')) return;
  const output = {
    timestamp: new Date().toISOString(),
    level: 'debug',
    message,
    ...data,
  };
  process.stdout.write(JSON.stringify(output) + '\n');
}

export function logInfo(message: string, data?: Record<string, any>): void {
  if (!shouldLog('info')) return;
  const output = {
    timestamp: new Date().toISOString(),
    level: 'info',
    message,
    ...data,
  };
  process.stdout.write(JSON.stringify(output) + '\n');
}

export function logWarn(message: string, data?: Record<string, any>): void {
  if (!shouldLog('warn')) return;
  const output = {
    timestamp: new Date().toISOString(),
    level: 'warn',
    message,
    ...data,
  };
  process.stdout.write(JSON.stringify(output) + '\n');
}

export function logError(message: string, data?: Record<string, any>): void {
  if (!shouldLog('error')) return;
  const output = {
    timestamp: new Date().toISOString(),
    level: 'error',
    message,
    ...data,
  };
  process.stderr.write(JSON.stringify(output) + '\n');
}

export function logAccess(log: AccessLog): void {
  process.stdout.write(JSON.stringify(log) + '\n');
}
