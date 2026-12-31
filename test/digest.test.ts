import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { readNight } from '../src/digest/reader.js';

const runsDir = fileURLToPath(new URL('../runs', import.meta.url));

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'rig-digest-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('readNight', () => {
  it('reads runs/2026-10-28.jsonl into 5 jobs and 1 bad line', () => {
    const digest = readNight(runsDir, '2026-10-28');
    expect(digest).not.toBeNull();
    expect(digest?.badLines).toBe(1);
    expect(digest?.rows).toEqual([
      {
        job: 'digest/render',
        owner: null,
        runs: 1,
        retries: 0,
        lastStatus: 'ok',
        lastError: null,
        firstAt: '2026-10-29T05:41:09+01:00',
        lastAt: '2026-10-29T05:41:09+01:00',
      },
      {
        job: 'fixtures/refresh',
        owner: 'rook',
        runs: 4,
        retries: 3,
        lastStatus: 'ok',
        lastError: 'upstream 503',
        firstAt: '2026-10-29T01:30:00+01:00',
        lastAt: '2026-10-29T01:37:00+01:00',
      },
      {
        job: 'lane/sync',
        owner: 'rook',
        runs: 8,
        retries: 1,
        lastStatus: 'ok',
        lastError: 'lock held',
        firstAt: '2026-10-28T23:00:06+01:00',
        lastAt: '2026-10-29T05:00:04+01:00',
      },
      {
        job: 'notes/backup',
        owner: 'lane-07',
        runs: 1,
        retries: 0,
        lastStatus: 'fail',
        lastError: 'quota exceeded',
        firstAt: '2026-10-29T04:00:01+01:00',
        lastAt: '2026-10-29T04:00:01+01:00',
      },
      {
        job: 'rig/rotate-logs',
        owner: 'lane-07',
        runs: 1,
        retries: 0,
        lastStatus: 'ok',
        lastError: null,
        firstAt: '2026-10-28T23:00:02+01:00',
        lastAt: '2026-10-28T23:00:02+01:00',
      },
    ]);
  });

  it('reads runs/2026-10-27.jsonl into 7 valid lines and 0 bad lines', () => {
    const digest = readNight(runsDir, '2026-10-27');
    expect(digest).not.toBeNull();
    expect(digest?.badLines).toBe(0);
    const totalRuns = digest?.rows.reduce((sum, row) => sum + row.runs, 0);
    expect(totalRuns).toBe(7);
    expect(digest?.rows.map((row) => row.job)).toEqual([
      'fixtures/refresh',
      'lane/sync',
      'notes/backup',
      'rig/rotate-logs',
    ]);
    const lane = digest?.rows.find((row) => row.job === 'lane/sync');
    expect(lane).toEqual({
      job: 'lane/sync',
      owner: 'rook',
      runs: 4,
      retries: 0,
      lastStatus: 'ok',
      lastError: null,
      firstAt: '2026-10-27T23:00:05+01:00',
      lastAt: '2026-10-28T05:00:04+01:00',
    });
  });

  it('returns null for a missing night', () => {
    expect(readNight(runsDir, '2026-10-29')).toBeNull();
  });

  it('returns null for invalid night strings and path escapes', () => {
    for (const night of ['', '2026-1-2', '2026/10/28', '2026-10-28.jsonl', '../2026-10-28', '2026-10-28 ']) {
      expect(readNight(runsDir, night)).toBeNull();
    }
  });

  it('returns empty rows for an existing empty file', () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, '2026-11-01.jsonl'), '');
    expect(readNight(dir, '2026-11-01')).toEqual({ rows: [], badLines: 0 });
  });

  it('counts invalid lines without throwing and still renders valid jobs', () => {
    const dir = makeTempDir();
    const lines = [
      'not json at all',
      '{"at":"2026-11-02T01:00:00+01:00","job":"a/job","status":"ok","owner":"rook"}',
      '[]',
      '"a string"',
      '{"job":"no-at","status":"ok","owner":"rook"}',
      '{"at":"2026-11-02T01:00:00+01:00","job":"","status":"ok","owner":"rook"}',
      '{"at":"2026-11-02T01:00:00+01:00","job":"bad/status","status":"done","owner":"rook"}',
      '{"at":"2026-11-02T01:00:00+01:00","job":"absent/owner","status":"ok"}',
      '{"at":"2026-11-02T01:00:00+01:00","job":"bad/owner","status":"ok","owner":7}',
      '{"at":"2026-11-02T01:00:00+01:00","job":"a/job","status":"retry","owner":null,"error":"boom"}',
      '',
      '{"at":"2026-11-02T01:00:00+01:00","job":"a/job","status":"ok","owner":null,"error":""}',
      '{"at":"2026-11-02T01:00:00+01:00","job":"b/job","status":"fail","owner":null,"error":"x"',
    ];
    writeFileSync(join(dir, '2026-11-02.jsonl'), `${lines.join('\n')}\n`);

    const digest = readNight(dir, '2026-11-02');
    expect(digest).toEqual({
      badLines: 10,
      rows: [
        {
          job: 'a/job',
          owner: 'rook',
          runs: 3,
          retries: 1,
          lastStatus: 'ok',
          lastError: 'boom',
          firstAt: '2026-11-02T01:00:00+01:00',
          lastAt: '2026-11-02T01:00:00+01:00',
        },
      ],
    });
  });

  it('keeps a row with owner null when the log never has a non-null owner', () => {
    const dir = makeTempDir();
    writeFileSync(
      join(dir, '2026-11-03.jsonl'),
      [
        '{"at":"2026-11-03T00:00:00+02:00","job":"owned/never","status":"retry","owner":null,"error":"first"}',
        '{"at":"2026-11-03T00:10:00+02:00","job":"owned/never","status":"ok","owner":null}',
        '{"at":"2026-11-03T00:20:00+02:00","job":"owned/later","status":"fail","owner":null,"error":"bad"}',
        '{"at":"2026-11-03T00:30:00+02:00","job":"owned/later","status":"ok","owner":"rook"}',
      ].join('\n') + '\n',
    );

    const digest = readNight(dir, '2026-11-03');
    expect(digest?.badLines).toBe(0);
    expect(digest?.rows).toEqual([
      {
        job: 'owned/later',
        owner: 'rook',
        runs: 2,
        retries: 0,
        lastStatus: 'ok',
        lastError: 'bad',
        firstAt: '2026-11-03T00:20:00+02:00',
        lastAt: '2026-11-03T00:30:00+02:00',
      },
      {
        job: 'owned/never',
        owner: null,
        runs: 2,
        retries: 1,
        lastStatus: 'ok',
        lastError: 'first',
        firstAt: '2026-11-03T00:00:00+02:00',
        lastAt: '2026-11-03T00:10:00+02:00',
      },
    ]);
  });

  it('returns null when the night path cannot be read as a file', () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, '2026-11-04.jsonl'));
    expect(readNight(dir, '2026-11-04')).toBeNull();
  });

  it('sorts jobs by code-unit order', () => {
    const dir = makeTempDir();
    writeFileSync(
      join(dir, '2026-11-05.jsonl'),
      ['z/job', 'A/job', 'a/job', 'Z/job']
        .map(
          (job, index) =>
            `{"at":"2026-11-05T00:0${index}:00+01:00","job":"${job}","status":"ok","owner":null}`,
        )
        .join('\n') + '\n',
    );
    expect(readNight(dir, '2026-11-05')?.rows.map((row) => row.job)).toEqual([
      'A/job',
      'Z/job',
      'a/job',
      'z/job',
    ]);
  });
});
