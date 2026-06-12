import { v4 as uuidv4 } from 'uuid';
import { Alert, CircuitBreakerState } from '../types';
import { RouteManager } from '../routes/manager';
import { logError } from '../utils/logger';

export class AlertManager {
  private alerts: Alert[] = [];
  private maxAlerts = 100;
  private lastAlertTime: Map<string, number> = new Map();
  private cooldownMs = 60000;

  public checkAndAlert(
    path: string,
    target: string,
    routeManager: RouteManager,
    circuitBreakerState: CircuitBreakerState
  ): void {
    const errorInfo = routeManager.getErrorRate(path);
    const total = errorInfo.success + errorInfo.failure;

    if (total <= 10 || errorInfo.errorRate <= 0.5) {
      return;
    }

    const lastTime = this.lastAlertTime.get(path) || 0;
    if (Date.now() - lastTime < this.cooldownMs) {
      return;
    }

    const alert: Alert = {
      id: uuidv4(),
      timestamp: Date.now(),
      target,
      successCount: errorInfo.success,
      failureCount: errorInfo.failure,
      errorRate: errorInfo.errorRate,
      circuitBreakerState,
      message: `High error rate on ${target}: ${(errorInfo.errorRate * 100).toFixed(1)}% (${errorInfo.failure}/${total} failures in last 60s)`,
    };

    this.alerts.unshift(alert);
    if (this.alerts.length > this.maxAlerts) {
      this.alerts = this.alerts.slice(0, this.maxAlerts);
    }

    this.lastAlertTime.set(path, Date.now());

    logError('HIGH_ERROR_RATE', {
      target,
      path,
      error_rate: errorInfo.errorRate,
      success_count: errorInfo.success,
      failure_count: errorInfo.failure,
      circuit_breaker_state: circuitBreakerState,
      alert_id: alert.id,
    });
  }

  public getAlerts(): Alert[] {
    return [...this.alerts];
  }

  public clearAlerts(): void {
    this.alerts = [];
  }
}

export class HealthManager {
  private startTime: number;
  private version: string;

  constructor(version: string = '1.0.0') {
    this.startTime = Date.now();
    this.version = version;
  }

  public getHealth() {
    return {
      status: 'healthy',
      version: this.version,
      start_time: new Date(this.startTime).toISOString(),
      uptime_ms: Date.now() - this.startTime,
      uptime_seconds: Math.floor((Date.now() - this.startTime) / 1000),
    };
  }
}
