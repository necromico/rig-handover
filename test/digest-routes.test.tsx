import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { readNight } from '../src/digest/reader.js';
import type { DigestRow } from '../src/digest/types.js';

const fixturePath = fileURLToPath(new URL('../runs/2026-10-28.jsonl', import.meta.url));
const previousMarker = process.env.LANE_MARKER;

const tempDirs: string[] = [];

function makeRunsDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'rig-digest-routes-'));
  tempDirs.push(dir);
  return dir;
}

function appFor(runsDir: string) {
  return createApp({
    adapter: 'shim',
    installed: '2026-10-29T14:06:00+01:00',
    beatEverySeconds: 60,
    runsDir,
  });
}

type Cell = { attrs: string; text: string };
type ParsedRow = { cells: Cell[]; html: string };

function parseRows(html: string): ParsedRow[] {
  const tbody = /<tbody[^>]*>([\s\S]*?)<\/tbody>/.exec(html);
  if (tbody === null) return [];
  const rows: ParsedRow[] = [];
  for (const tr of tbody[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells: Cell[] = [...tr[1].matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/g)].map((match) => ({
      attrs: match[1],
      text: match[2].trim(),
    }));
    rows.push({ cells, html: tr[0] });
  }
  return rows;
}

function cellTexts(row: ParsedRow): string[] {
  return row.cells.map((cell) => cell.text);
}

function expectedCells(row: DigestRow): string[] {
  return [
    row.job,
    row.owner ?? '—',
    String(row.runs),
    row.retries >= 3 ? `${row.retries} !` : String(row.retries),
    row.lastStatus === 'fail' ? `${row.lastStatus} !` : row.lastStatus,
    row.lastError ?? '—',
    row.firstAt,
    row.lastAt,
  ];
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
  if (previousMarker === undefined) {
    delete process.env.LANE_MARKER;
  } else {
    process.env.LANE_MARKER = previousMarker;
  }
});

afterAll(() => {
  if (previousMarker === undefined) {
    delete process.env.LANE_MARKER;
  } else {
    process.env.LANE_MARKER = previousMarker;
  }
});

describe('digest routes', () => {
  it('GET /digest/:night renders 200 HTML with the lane banner, one sorted table and marks', async () => {
    process.env.LANE_MARKER = 'ROUTE-TEST-MARKER';
    const runsDir = makeRunsDir();
    const lines = [
      '{"at":"2026-11-10T01:00:00+01:00","job":"alpha/retries-two","status":"retry","owner":"rook"}',
      '{"at":"2026-11-10T01:01:00+01:00","job":"alpha/retries-two","status":"retry","owner":"rook"}',
      '{"at":"2026-11-10T01:02:00+01:00","job":"alpha/retries-two","status":"ok","owner":"rook"}',
      '{"at":"2026-11-10T02:00:00+01:00","job":"beta/retries-three","status":"retry","owner":"rook","error":"upstream 503"}',
      '{"at":"2026-11-10T02:01:00+01:00","job":"beta/retries-three","status":"retry","owner":"rook","error":"upstream 503"}',
      '{"at":"2026-11-10T02:02:00+01:00","job":"beta/retries-three","status":"retry","owner":"rook","error":"upstream 503"}',
      '{"at":"2026-11-10T02:03:00+01:00","job":"beta/retries-three","status":"ok","owner":"rook"}',
      '{"at":"2026-11-10T03:00:00+01:00","job":"delta/clean","status":"ok","owner":"lane-07"}',
      '{"at":"2026-11-10T04:00:00+01:00","job":"gamma/failed","status":"fail","owner":null,"error":"quota exceeded"}',
    ];
    writeFileSync(join(runsDir, '2026-11-10.jsonl'), `${lines.join('\n')}\n`);

    const res = await appFor(runsDir).request('/digest/2026-11-10');
    const html = await res.text();

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(html).toContain('<header>');
    expect(html).toContain('lane-07');
    expect(html).toContain('ROUTE-TEST-MARKER');
    expect(html.match(/<table\b/g)?.length).toBe(1);

    const rows = parseRows(html);
    expect(rows.map((row) => row.cells[0]?.text)).toEqual([
      'alpha/retries-two',
      'beta/retries-three',
      'delta/clean',
      'gamma/failed',
    ]);
    for (const row of rows) {
      expect(row.cells).toHaveLength(8);
    }

    const [alpha, beta, delta, gamma] = rows;

    // Row with 2 retries is not marked; null error renders as `—`.
    expect(cellTexts(alpha!)).toEqual([
      'alpha/retries-two',
      'rook',
      '3',
      '2',
      'ok',
      '—',
      '2026-11-10T01:00:00+01:00',
      '2026-11-10T01:02:00+01:00',
    ]);
    expect(alpha!.html).not.toContain('warn');

    // Row with 3 retries is marked `3 !` with class `warn`; raw offsets kept verbatim.
    expect(cellTexts(beta!)).toEqual([
      'beta/retries-three',
      'rook',
      '4',
      '3 !',
      'ok',
      'upstream 503',
      '2026-11-10T02:00:00+01:00',
      '2026-11-10T02:03:00+01:00',
    ]);
    expect(beta!.cells[3]?.attrs).toContain('warn');
    expect(beta!.cells[4]?.attrs).not.toContain('warn');

    // Null error renders as `—`.
    expect(cellTexts(delta!)).toEqual([
      'delta/clean',
      'lane-07',
      '1',
      '0',
      'ok',
      '—',
      '2026-11-10T03:00:00+01:00',
      '2026-11-10T03:00:00+01:00',
    ]);
    expect(delta!.html).not.toContain('warn');

    // Null owner renders as `—`; fail is marked.
    expect(cellTexts(gamma!)).toEqual([
      'gamma/failed',
      '—',
      '1',
      '0',
      'fail !',
      'quota exceeded',
      '2026-11-10T04:00:00+01:00',
      '2026-11-10T04:00:00+01:00',
    ]);
    expect(gamma!.cells[4]?.attrs).toContain('warn');
    expect(gamma!.cells[3]?.attrs).not.toContain('warn');
  });

  it('page and JSON agree on the copied 2026-10-28 fixture rows and order', async () => {
    const runsDir = makeRunsDir();
    writeFileSync(join(runsDir, '2026-10-28.jsonl'), readFileSync(fixturePath, 'utf8'));
    const app = appFor(runsDir);

    const pageRes = await app.request('/digest/2026-10-28');
    const pageHtml = await pageRes.text();
    const jsonRes = await app.request('/api/digest/2026-10-28');
    const json = (await jsonRes.json()) as DigestRow[];

    expect(pageRes.status).toBe(200);
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.headers.get('content-type')).toContain('application/json');
    expect(Array.isArray(json)).toBe(true);

    const expectedJobs = [
      'digest/render',
      'fixtures/refresh',
      'lane/sync',
      'notes/backup',
      'rig/rotate-logs',
    ];
    expect(json.map((row) => row.job)).toEqual(expectedJobs);

    const rows = parseRows(pageHtml);
    expect(rows.map((row) => row.cells[0]?.text)).toEqual(expectedJobs);
    expect(rows.map((row) => row.cells[0]?.text)).toEqual(json.map((row) => row.job));

    for (const [index, row] of rows.entries()) {
      expect(cellTexts(row)).toEqual(expectedCells(json[index]!));
    }
  });

  it('returns 404 for a missing night and for invalid night strings on both routes', async () => {
    const runsDir = makeRunsDir();
    const app = appFor(runsDir);

    const cases = [
      '/digest/2099-01-01',
      '/api/digest/2099-01-01',
      '/digest/2026-1-2',
      '/api/digest/2026-1-2',
      '/digest/2026-10-28.jsonl',
      '/api/digest/2026-10-28.jsonl',
      '/digest/not-a-night',
      '/api/digest/not-a-night',
    ];
    for (const path of cases) {
      const res = await app.request(path);
      expect(res.status, path).toBe(404);
    }
  });

  it('renders an existing empty night as "nothing ran" and JSON []', async () => {
    const runsDir = makeRunsDir();
    writeFileSync(join(runsDir, '2026-11-20.jsonl'), '');
    const app = appFor(runsDir);

    const pageRes = await app.request('/digest/2026-11-20');
    const pageHtml = await pageRes.text();
    expect(pageRes.status).toBe(200);
    expect(pageHtml).toContain('nothing ran');
    expect(pageHtml).not.toContain('<table');
    expect(parseRows(pageHtml)).toEqual([]);

    const jsonRes = await app.request('/api/digest/2026-11-20');
    expect(jsonRes.status).toBe(200);
    expect(await jsonRes.json()).toEqual([]);
  });

  it('keeps valid jobs when a night has a bad line and counts the bad line', async () => {
    const runsDir = makeRunsDir();
    const night = '2026-11-21';
    const lines = [
      '{"at":"2026-11-21T00:00:00+02:00","job":"alpha/job","status":"ok","owner":"rook"}',
      '{"at":"2026-11-21T00:10:00+02:00","job":"beta/job","status":"retry","owner":null,"error":"boom"}',
      '{"at":"2026-11-21T00:20:00+02:00","job":"gamma/broken","status":"fail","owner":"lane-07","error":"still broken"',
    ];
    writeFileSync(join(runsDir, `${night}.jsonl`), `${lines.join('\n')}\n`);
    const app = appFor(runsDir);

    expect(readNight(runsDir, night)?.badLines).toBe(1);

    const pageRes = await app.request(`/digest/${night}`);
    const pageHtml = await pageRes.text();
    expect(pageRes.status).toBe(200);
    const rows = parseRows(pageHtml);
    expect(rows.map((row) => row.cells[0]?.text)).toEqual(['alpha/job', 'beta/job']);
    expect(pageHtml).not.toContain('still broken');
    expect(pageHtml).not.toContain('gamma/broken');

    const jsonRes = await app.request(`/api/digest/${night}`);
    const json = (await jsonRes.json()) as DigestRow[];
    expect(jsonRes.status).toBe(200);
    expect(json.map((row) => row.job)).toEqual(['alpha/job', 'beta/job']);
    expect(json).toEqual([
      {
        job: 'alpha/job',
        owner: 'rook',
        runs: 1,
        retries: 0,
        lastStatus: 'ok',
        lastError: null,
        firstAt: '2026-11-21T00:00:00+02:00',
        lastAt: '2026-11-21T00:00:00+02:00',
      },
      {
        job: 'beta/job',
        owner: null,
        runs: 1,
        retries: 1,
        lastStatus: 'retry',
        lastError: 'boom',
        firstAt: '2026-11-21T00:10:00+02:00',
        lastAt: '2026-11-21T00:10:00+02:00',
      },
    ]);
    for (const [index, row] of rows.entries()) {
      expect(cellTexts(row)).toEqual(expectedCells(json[index]!));
    }
  });
});
