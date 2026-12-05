import { describe, expect, it } from 'vitest';
import type { ErrorReporter } from '@pivot/shared';
import {
  ESPN_OUTAGE_ALERT_AFTER_MS,
  ESPN_OUTAGE_REPEAT_MS,
  EspnOutageMonitor,
} from './espnOutage.js';

const POLL_MS = 30_000;
const FORBIDDEN = 'ESPN request failed: 403 Forbidden';

function setup() {
  let clock = Date.parse('2026-12-03T20:00:00Z');
  const reports: { message: string; context: Record<string, unknown> | undefined }[] = [];
  const lines: string[] = [];
  const reporter: ErrorReporter = {
    captureException: (error, context) => reports.push({ message: error.message, context }),
  };
  const monitor = new EspnOutageMonitor({
    reporter,
    now: () => clock,
    log: (line) => lines.push(line),
  });
  const advance = (ms: number) => {
    clock += ms;
  };
  /** Fails one poll every 30s for `ms`, starting now. */
  const failFor = (ms: number) => {
    for (let elapsed = 0; elapsed <= ms; elapsed += POLL_MS) {
      monitor.failure(FORBIDDEN);
      advance(POLL_MS);
    }
  };
  return { monitor, reports, lines, advance, failFor };
}

describe('EspnOutageMonitor', () => {
  it('stays quiet through short failure runs that recover', () => {
    const { monitor, reports, lines, failFor } = setup();
    failFor(ESPN_OUTAGE_ALERT_AFTER_MS - 2 * POLL_MS);
    monitor.success();
    failFor(ESPN_OUTAGE_ALERT_AFTER_MS - 2 * POLL_MS);
    expect(reports).toEqual([]);
    expect(lines).toEqual([]);
  });

  it('alerts once after five minutes of failures, with the reason', () => {
    const { reports, lines, failFor } = setup();
    failFor(ESPN_OUTAGE_ALERT_AFTER_MS + 2 * POLL_MS);
    expect(reports).toHaveLength(1);
    expect(reports[0]?.message).toMatch(/^ESPN scoreboard failing for 5m \(11 polls\): .*403/);
    expect(reports[0]?.context).toMatchObject({
      reason: FORBIDDEN,
      failingSince: '2026-12-03T20:00:00.000Z',
    });
    expect(lines).toEqual([expect.stringMatching(/^\[runner\] ALERT ESPN scoreboard failing/)]);
  });

  it('repeats hourly while the outage lasts', () => {
    const { reports, failFor } = setup();
    failFor(ESPN_OUTAGE_ALERT_AFTER_MS + 2 * ESPN_OUTAGE_REPEAT_MS);
    expect(reports).toHaveLength(3);
  });

  it('logs the recovery after an alert and starts a fresh count', () => {
    const { monitor, reports, lines, failFor } = setup();
    failFor(ESPN_OUTAGE_ALERT_AFTER_MS);
    monitor.success();
    expect(lines.at(-1)).toMatch(/^\[runner\] ESPN scoreboard recovered after 5m/);
    failFor(ESPN_OUTAGE_ALERT_AFTER_MS - 2 * POLL_MS);
    expect(reports).toHaveLength(1);
  });
});
