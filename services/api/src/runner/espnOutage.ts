import type { ErrorReporter } from '@pivot/shared';

/** How long ESPN must fail without a single success before the first alert. */
export const ESPN_OUTAGE_ALERT_AFTER_MS = 5 * 60_000;
/** While the outage lasts, alert again this often so a long one stays visible. */
export const ESPN_OUTAGE_REPEAT_MS = 60 * 60_000;

export interface EspnOutageMonitorDeps {
  reporter: ErrorReporter;
  now?: () => number;
  log?: (line: string) => void;
}

/**
 * Watches the runner's scoreboard polls. One failed poll is normal (ESPN is unofficial and flaky),
 * so a single failure only logs. A run of failures with no success for
 * `ESPN_OUTAGE_ALERT_AFTER_MS` logs an `[runner] ALERT` line and reports to Sentry, then repeats
 * every `ESPN_OUTAGE_REPEAT_MS` until a poll succeeds. The first success after an alert logs the
 * recovery.
 *
 * Added after ESPN refused the runner's shared Fly egress IP with 403s for days (Dec 2026). The
 * failures only showed up as routine log lines, so a whole game night went untracked.
 */
export class EspnOutageMonitor {
  private failingSince: number | null = null;
  private failures = 0;
  private lastAlertAt: number | null = null;
  private lastReason = '';
  private readonly now: () => number;
  private readonly log: (line: string) => void;

  constructor(private readonly deps: EspnOutageMonitorDeps) {
    this.now = deps.now ?? Date.now;
    this.log = deps.log ?? ((line) => console.error(line));
  }

  success(): void {
    if (this.failingSince !== null && this.lastAlertAt !== null) {
      const minutes = Math.floor((this.now() - this.failingSince) / 60_000);
      this.log(
        `[runner] ESPN scoreboard recovered after ${minutes}m and ${this.failures} failed polls`,
      );
    }
    this.failingSince = null;
    this.failures = 0;
    this.lastAlertAt = null;
  }

  failure(reason: string): void {
    const now = this.now();
    this.failingSince ??= now;
    this.failures += 1;
    this.lastReason = reason;

    const failingFor = now - this.failingSince;
    if (failingFor < ESPN_OUTAGE_ALERT_AFTER_MS) return;
    if (this.lastAlertAt !== null && now - this.lastAlertAt < ESPN_OUTAGE_REPEAT_MS) return;

    this.lastAlertAt = now;
    const minutes = Math.floor(failingFor / 60_000);
    const message = `ESPN scoreboard failing for ${minutes}m (${this.failures} polls): ${reason}`;
    this.log(`[runner] ALERT ${message}`);
    this.deps.reporter.captureException(new Error(message), {
      reason: this.lastReason,
      failingSince: new Date(this.failingSince).toISOString(),
      failedPolls: this.failures,
    });
  }
}
