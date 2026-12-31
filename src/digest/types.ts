// Contract for the morning digest (plan.md § 1). The page and the JSON route both
// render from these rows, so they can never disagree (ADR 0001).

export type RunStatus = 'ok' | 'retry' | 'fail';

export type DigestRow = {
  job: string;
  /** null when the log has no owner for the job; render as `—`. */
  owner: string | null;
  /** Total run-log lines for this job. */
  runs: number;
  /** Lines whose status is `retry`. */
  retries: number;
  /** Status of the job's latest line. */
  lastStatus: RunStatus;
  /** Most recent non-null error for the job, or null if none. */
  lastError: string | null;
  /** Raw `at` strings from the log, original UTC offset kept (never converted). */
  firstAt: string;
  lastAt: string;
};

export type NightDigest = {
  /** One row per job, sorted by `job` ascending (code-unit order). */
  rows: DigestRow[];
  /** Lines that were not valid run-log entries; counted, never thrown. */
  badLines: number;
};

/**
 * Reads `runs/<night>.jsonl` (night is `YYYY-MM-DD`) into one row per job.
 * Returns null when the night's file does not exist; an existing empty file
 * returns `{ rows: [], badLines: 0 }`. Unparseable lines increment `badLines`
 * and never throw.
 */
export declare function readNight(runsDir: string, night: string): NightDigest | null;
