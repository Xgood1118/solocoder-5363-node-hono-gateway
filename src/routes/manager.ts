import { CircuitBreaker } from '../circuit-breaker';
import { RateLimiter } from '../rate-limiter';
import { GatewayConfig, RouteConfig, RouteStats } from '../types';

export interface ManagedRoute {
  config: RouteConfig;
  rateLimiter?: RateLimiter;
  circuitBreaker?: CircuitBreaker;
  stats: RouteStats;
  roundRobinIndex: number;
}

export class RouteManager {
  private routes: Map<string, ManagedRoute> = new Map();
  private routeList: ManagedRoute[] = [];
  private errorTimestamps: Map<string, { success: number[]; failure: number[] }> = new Map();

  public loadConfig(config: GatewayConfig, onCircuitBreakerTrip?: (path: string) => void): void {
    const newRoutes = new Map<string, ManagedRoute>();
    const newList: ManagedRoute[] = [];

    config.routes.forEach(routeConfig => {
      const existing = this.routes.get(routeConfig.path);

      const rateLimiter = routeConfig.rate_limit
        ? new RateLimiter(routeConfig.rate_limit)
        : undefined;

      const circuitBreaker = routeConfig.circuit_breaker
        ? new CircuitBreaker(routeConfig.circuit_breaker, () => {
            if (onCircuitBreakerTrip) onCircuitBreakerTrip(routeConfig.path);
          })
        : undefined;

      const stats: RouteStats = existing?.stats || {
        path: routeConfig.path,
        requests: 0,
        rateLimited: 0,
        circuitBreakerTripped: 0,
        successCount: 0,
        failureCount: 0,
        last60sSuccess: 0,
        last60sFailure: 0,
        activeConnections: 0,
        totalDurationMs: 0,
        statusCounts: {},
        durationBuckets: {
          '0.1': 0,
          '0.5': 0,
          '1': 0,
          '5': 0,
          '+Inf': 0,
        },
        methodRequests: {},
        methodStatusCounts: {},
        methodDurationBuckets: {},
        methodTotalDurationMs: {},
      };

      const managed: ManagedRoute = {
        config: routeConfig,
        rateLimiter,
        circuitBreaker,
        stats,
        roundRobinIndex: 0,
      };

      newRoutes.set(routeConfig.path, managed);
      newList.push(managed);

      if (!this.errorTimestamps.has(routeConfig.path)) {
        this.errorTimestamps.set(routeConfig.path, { success: [], failure: [] });
      }
    });

    this.routes = newRoutes;
    this.routeList = newList;
  }

  public match(path: string, method: string): ManagedRoute | null {
    for (const route of this.routeList) {
      if (path.startsWith(route.config.path) && route.config.methods.includes(method as any)) {
        return route;
      }
    }
    return null;
  }

  public getAllRoutes(): ManagedRoute[] {
    return this.routeList;
  }

  public getRoute(path: string): ManagedRoute | undefined {
    return this.routes.get(path);
  }

  public getNextTarget(route: ManagedRoute): string {
    const targets = Array.isArray(route.config.target)
      ? route.config.target
      : [route.config.target];

    if (targets.length === 1) {
      return targets[0];
    }

    const target = targets[route.roundRobinIndex % targets.length];
    route.roundRobinIndex = (route.roundRobinIndex + 1) % targets.length;
    return target;
  }

  public recordRequest(path: string, success: boolean, status: number, durationMs?: number, method?: string): void {
    const route = this.routes.get(path);
    if (!route) return;

    route.stats.requests++;
    const now = Date.now();
    const timestamps = this.errorTimestamps.get(path);

    const statusKey = String(status);
    route.stats.statusCounts[statusKey] = (route.stats.statusCounts[statusKey] || 0) + 1;

    if (method) {
      route.stats.methodRequests[method] = (route.stats.methodRequests[method] || 0) + 1;
      if (!route.stats.methodStatusCounts[method]) {
        route.stats.methodStatusCounts[method] = {};
      }
      route.stats.methodStatusCounts[method][statusKey] = (route.stats.methodStatusCounts[method][statusKey] || 0) + 1;
    }

    if (status >= 500) {
      route.stats.failureCount++;
      if (timestamps) {
        timestamps.failure.push(now);
      }
    } else {
      route.stats.successCount++;
      if (timestamps) {
        timestamps.success.push(now);
      }
    }

    if (durationMs !== undefined) {
      route.stats.totalDurationMs += durationMs;
      this.recordDurationBucket(path, durationMs, method);
    }

    this.update60sCounts(path, timestamps);
  }

  private recordDurationBucket(path: string, durationMs: number, method?: string): void {
    const route = this.routes.get(path);
    if (!route) return;

    const durationSec = durationMs / 1000;
    const buckets = route.stats.durationBuckets;

    if (durationSec <= 0.1) {
      buckets['0.1']++;
    } else if (durationSec <= 0.5) {
      buckets['0.5']++;
    } else if (durationSec <= 1) {
      buckets['1']++;
    } else if (durationSec <= 5) {
      buckets['5']++;
    } else {
      buckets['+Inf']++;
    }

    if (method) {
      if (!route.stats.methodDurationBuckets[method]) {
        route.stats.methodDurationBuckets[method] = { '0.1': 0, '0.5': 0, '1': 0, '5': 0, '+Inf': 0 };
      }
      route.stats.methodTotalDurationMs[method] = (route.stats.methodTotalDurationMs[method] || 0) + durationMs;
      const mb = route.stats.methodDurationBuckets[method];
      if (durationSec <= 0.1) {
        mb['0.1']++;
      } else if (durationSec <= 0.5) {
        mb['0.5']++;
      } else if (durationSec <= 1) {
        mb['1']++;
      } else if (durationSec <= 5) {
        mb['5']++;
      } else {
        mb['+Inf']++;
      }
    }
  }

  public recordRateLimited(path: string): void {
    const route = this.routes.get(path);
    if (route) {
      route.stats.rateLimited++;
    }
  }

  public recordCircuitBreakerTripped(path: string): void {
    const route = this.routes.get(path);
    if (route) {
      route.stats.circuitBreakerTripped++;
    }
  }

  public incrementActiveConnection(path: string): void {
    const route = this.routes.get(path);
    if (route) {
      route.stats.activeConnections++;
    }
  }

  public decrementActiveConnection(path: string): void {
    const route = this.routes.get(path);
    if (route && route.stats.activeConnections > 0) {
      route.stats.activeConnections--;
    }
  }

  private update60sCounts(path: string, timestamps?: { success: number[]; failure: number[] }): void {
    if (!timestamps) return;

    const cutoff = Date.now() - 60000;
    timestamps.success = timestamps.success.filter(t => t > cutoff);
    timestamps.failure = timestamps.failure.filter(t => t > cutoff);

    const route = this.routes.get(path);
    if (route) {
      route.stats.last60sSuccess = timestamps.success.length;
      route.stats.last60sFailure = timestamps.failure.length;
    }
  }

  public getErrorRate(path: string): { errorRate: number; success: number; failure: number } {
    const timestamps = this.errorTimestamps.get(path);
    if (!timestamps) {
      return { errorRate: 0, success: 0, failure: 0 };
    }

    this.update60sCounts(path, timestamps);
    const total = timestamps.success.length + timestamps.failure.length;
    const errorRate = total > 0 ? timestamps.failure.length / total : 0;

    return {
      errorRate,
      success: timestamps.success.length,
      failure: timestamps.failure.length,
    };
  }

  public cleanupOldTimestamps(): void {
    const cutoff = Date.now() - 300000;
    for (const [, timestamps] of this.errorTimestamps) {
      timestamps.success = timestamps.success.filter(t => t > cutoff);
      timestamps.failure = timestamps.failure.filter(t => t > cutoff);
    }
  }
}
