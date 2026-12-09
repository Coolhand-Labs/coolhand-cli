import http from 'http';
import { AddressInfo } from 'net';
import { run } from '../../src/commands/get-apprentice-comparison.js';
import { upsertClient } from '../../src/config.js';
import { logger } from '../../src/logger.js';
import { createTmpHome, TmpHome } from '../helpers/tmp-home.js';
import { apprenticeComparisonExample, apprenticeComparisonSummary } from '../fixtures/apprentice-comparison.js';

/**
 * Real-transport proof: no SDK mock. A local HTTP server stands in for `/api/v2/apprentice_comparisons`
 * and the command runs through the real `coolhand-node` service, so the wire format (query string,
 * `X-API-Key` header, pagination headers, status handling) is asserted as the server would see it.
 */

const PATH = '/api/v2/apprentice_comparisons';
const PRIVATE_KEY = 'priv-test-key-not-a-secret';

interface Seen {
  url: URL;
  apiKey: string | undefined;
}

interface FakeServer {
  url: string;
  seen: Seen[];
  respond: (status: number, body: unknown, headers?: Record<string, string>) => void;
  close(): Promise<void>;
}

async function startFakeCoolhand(): Promise<FakeServer> {
  const seen: Seen[] = [];
  let reply: { status: number; body: unknown; headers: Record<string, string> } | undefined;
  const server = http.createServer((req, res) => {
    seen.push({ url: new URL(req.url ?? '/', 'http://127.0.0.1'), apiKey: req.headers['x-api-key'] as string | undefined });
    const r = reply ?? { status: 200, body: {}, headers: {} };
    res.writeHead(r.status, { 'Content-Type': 'application/json', ...r.headers });
    res.end(JSON.stringify(r.body));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    seen,
    respond: (status, body, headers = {}) => {
      reply = { status, body, headers };
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

const pageHeaders = { 'X-Page': '2', 'X-Per-Page': '10', 'X-Total-Count': '25', 'X-Total-Pages': '3' };
const body = { summary: apprenticeComparisonSummary, examples: [apprenticeComparisonExample] };

describe('get-apprentice-comparison over a real HTTP transport', () => {
  let home: TmpHome;
  let server: FakeServer;
  let jsonSpy: jest.SpyInstance;
  let infoSpy: jest.SpyInstance;

  const jsonOut = (): Array<{ ok: boolean; result?: unknown; error?: string; message?: string }> =>
    jsonSpy.mock.calls.map(([payload]) => payload);
  const infoOut = (): string => infoSpy.mock.calls.map(([msg]) => msg).join('\n');

  beforeEach(async () => {
    home = await createTmpHome();
    server = await startFakeCoolhand();
    jsonSpy = jest.spyOn(logger, 'json').mockImplementation(() => {});
    infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => {});
    await upsertClient({
      client_id: 'c1',
      client_name: 'Test',
      private_key: PRIVATE_KEY,
      base_url: server.url,
      saved_at: new Date().toISOString(),
    });
  });

  afterEach(async () => {
    jsonSpy.mockRestore();
    infoSpy.mockRestore();
    await server.close();
    await home.cleanup();
  });

  test('no flags: bare request with the private key, pagination read from the headers', async () => {
    server.respond(200, body, pageHeaders);
    expect(await run({ json: true })).toBe(0);
    expect(server.seen).toHaveLength(1);
    expect(server.seen[0].url.pathname).toBe(PATH);
    expect(server.seen[0].url.search).toBe('');
    expect(server.seen[0].apiKey).toBe(PRIVATE_KEY);
    expect(jsonOut()[0]).toMatchObject({
      ok: true,
      result: {
        summary: { calls: 1, comparison: { apprentice_right: 1 } },
        examples: [{ log_id: 'log_1', category: 'apprentice_right' }],
        pagination: { current_page: 2, per_page: 10, total_count: 25, total_pages: 3 },
      },
    });
  });

  test('sends every option, `per` as the wire name', async () => {
    server.respond(200, body, pageHeaders);
    await run({
      workloadId: 'wl_1',
      since: '2026-12-01T00:00:00+02:00',
      until: '2026-12-08T00:00:00Z',
      category: 'both_wrong',
      answerKey: 'category_id',
      page: 2,
      per: 10,
    });
    const params = server.seen[0].url.searchParams;
    expect(params.get('workload_id')).toBe('wl_1');
    expect(params.get('since')).toBe('2026-12-01T00:00:00+02:00');
    expect(params.get('until')).toBe('2026-12-08T00:00:00Z');
    expect(params.get('category')).toBe('both_wrong');
    expect(params.get('answer_key')).toBe('category_id');
    expect(params.get('page')).toBe('2');
    expect(params.get('per')).toBe('10');
    expect(params.has('per_page')).toBe(false);
    expect(server.seen[0].url.search).not.toContain(' ');
  });

  test('only the options that were set are sent', async () => {
    server.respond(200, body, pageHeaders);
    await run({ category: 'both_right' });
    expect([...server.seen[0].url.searchParams.keys()]).toEqual(['category']);
  });

  test('text output prints the summary, the example and the page line', async () => {
    server.respond(200, body, pageHeaders);
    expect(await run({})).toBe(0);
    const out = infoOut();
    expect(out).toContain('Calls: 1');
    expect(out).toContain('log_1  apprentice_right  differ');
    expect(out).toContain('Page 2 of 3 (25 total)');
  });

  test('a window with no calls is a normal result', async () => {
    server.respond(
      200,
      { summary: { ...apprenticeComparisonSummary, calls: 0, answer_key: null, agreement_rate: null }, examples: [] },
      { 'X-Page': '1', 'X-Per-Page': '25', 'X-Total-Count': '0', 'X-Total-Pages': '0' }
    );
    expect(await run({})).toBe(0);
    expect(infoOut()).toContain('No examples on this page.');
  });

  test.each([
    [401, '{"error":"Unauthorized"}', 'coolhand login --scope private'],
    [422, '{"errors":{"category":["is not included in the list"]}}', 'is not included in the list'],
    [504, '{"errors":{"system":["The comparison timed out"]}}', 'Shorten the window'],
  ])('a %i response exits 1 with a useful message', async (status, errorBody, expected) => {
    server.respond(status, JSON.parse(errorBody));
    expect(await run({ json: true })).toBe(1);
    expect(jsonOut()[0]).toMatchObject({ ok: false, error: 'APPRENTICE_COMPARISON_ERROR', message: expect.stringContaining(expected) });
  });
});
