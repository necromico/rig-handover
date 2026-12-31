import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DigestRow, NightDigest, RunStatus } from './types.js';

const NIGHT_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

type RunEntry = {
  at: string;
  job: string;
  status: RunStatus;
  owner: string | null;
  error: string | null;
};

function isRunStatus(value: unknown): value is RunStatus {
  return value === 'ok' || value === 'retry' || value === 'fail';
}

function parseEntry(line: string): RunEntry | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;

  const record = value as Record<string, unknown>;
  const { at, job, status, owner, error } = record;

  if (typeof at !== 'string' || at.length === 0) return null;
  if (typeof job !== 'string' || job.length === 0) return null;
  if (!isRunStatus(status)) return null;
  if (owner !== null && typeof owner !== 'string') return null;

  return {
    at,
    job,
    status,
    owner,
    error: typeof error === 'string' && error.length > 0 ? error : null,
  };
}

type JobState = {
  owner: string | null;
  runs: number;
  retries: number;
  lastStatus: RunStatus;
  lastError: string | null;
  firstAt: string;
  lastAt: string;
};

/**
 * Reads `runs/<night>.jsonl` (night is `YYYY-MM-DD`) into one row per job.
 * Returns null when the night's file does not exist or cannot be read; an
 * existing empty file returns `{ rows: [], badLines: 0 }`. Unparseable or
 * invalid lines increment `badLines` and never throw.
 */
export function readNight(runsDir: string, night: string): NightDigest | null {
  if (!NIGHT_PATTERN.test(night)) return null;

  let content: string;
  try {
    content = readFileSync(join(runsDir, `${night}.jsonl`), 'utf8');
  } catch {
    return null;
  }

  const lines = content.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

  const jobs = new Map<string, JobState>();
  let badLines = 0;

  for (const line of lines) {
    const entry = parseEntry(line);
    if (entry === null) {
      badLines += 1;
      continue;
    }

    const existing = jobs.get(entry.job);
    if (existing === undefined) {
      jobs.set(entry.job, {
        owner: entry.owner,
        runs: 1,
        retries: entry.status === 'retry' ? 1 : 0,
        lastStatus: entry.status,
        lastError: entry.error,
        firstAt: entry.at,
        lastAt: entry.at,
      });
      continue;
    }

    existing.runs += 1;
    if (entry.status === 'retry') existing.retries += 1;
    if (entry.owner !== null) existing.owner = entry.owner;
    existing.lastStatus = entry.status;
    if (entry.error !== null) existing.lastError = entry.error;
    existing.lastAt = entry.at;
  }

  const rows: DigestRow[] = [...jobs.entries()]
    .map(([job, state]) => ({ job, ...state }))
    .sort((a, b) => (a.job < b.job ? -1 : a.job > b.job ? 1 : 0));

  return { rows, badLines };
}
