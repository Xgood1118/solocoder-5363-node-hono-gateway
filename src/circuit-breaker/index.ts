import { CircuitBreakerConfig, CircuitBreakerState, CircuitBreakerStatus } from '../types';

export class CircuitBreaker {
  private status: CircuitBreakerStatus;
  private config: CircuitBreakerConfig;
  private onTrip?: () => void;

  constructor(config: CircuitBreakerConfig, onTrip?: () => void) {
    this.config = config;
    this.onTrip = onTrip;
    this.status = {
      state: 'closed',
      failureCount: 0,
      openUntil: 0,
      halfOpenRequestSent: false,
    };
  }

  public getState(): CircuitBreakerState {
    this.maybeTransitionToHalfOpen();
    return this.status.state;
  }

  public canProceed(): { allowed: boolean; state: CircuitBreakerState } {
    this.maybeTransitionToHalfOpen();

    if (this.status.state === 'closed') {
      return { allowed: true, state: 'closed' };
    }

    if (this.status.state === 'open') {
      return { allowed: false, state: 'open' };
    }

    if (this.status.state === 'half-open') {
      if (!this.status.halfOpenRequestSent) {
        this.status.halfOpenRequestSent = true;
        return { allowed: true, state: 'half-open' };
      }
      return { allowed: false, state: 'half-open' };
    }

    return { allowed: false, state: this.status.state };
  }

  public recordSuccess(): void {
    if (this.status.state === 'half-open') {
      this.status.state = 'closed';
      this.status.failureCount = 0;
      this.status.halfOpenRequestSent = false;
    } else if (this.status.state === 'closed') {
      this.status.failureCount = 0;
    }
  }

  public recordFailure(): void {
    if (this.status.state === 'half-open') {
      this.status.state = 'open';
      this.status.openUntil = Date.now() + this.config.open_duration_ms;
      this.status.halfOpenRequestSent = false;
      if (this.onTrip) this.onTrip();
    } else if (this.status.state === 'closed') {
      this.status.failureCount++;
      if (this.status.failureCount >= this.config.failure_threshold) {
        this.status.state = 'open';
        this.status.openUntil = Date.now() + this.config.open_duration_ms;
        if (this.onTrip) this.onTrip();
      }
    }
  }

  private maybeTransitionToHalfOpen(): void {
    if (this.status.state === 'open' && Date.now() >= this.status.openUntil) {
      this.status.state = 'half-open';
      this.status.halfOpenRequestSent = false;
    }
  }

  public reset(): void {
    this.status = {
      state: 'closed',
      failureCount: 0,
      openUntil: 0,
      halfOpenRequestSent: false,
    };
  }

  public getStatus(): CircuitBreakerStatus {
    this.maybeTransitionToHalfOpen();
    return { ...this.status };
  }
}

export function isFailureStatus(status: number): boolean {
  return status >= 500 && status < 600;
}
