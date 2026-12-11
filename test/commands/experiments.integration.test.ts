import http from 'http';
import { AddressInfo } from 'net';
import { run as runListExperiments } from '../../src/commands/list-experiments.js';
import { run as runGetExperiment, runByKey } from '../../src/commands/get-experiment.js';
import { run as runSearchLogs } from '../../src/commands/search-logs.js';
import { upsertClient } from '../../src/config.js';
import { logger } from '../../src/logger.js';
import { createTmpHome, TmpHome } from '../helpers/tmp-home.js';
import { experimentDetail } from '../fixtures/experiment.js';

/**
 * Real-transport proof: no SDK mock. A local HTTP server stands in for the experiments and log
 * search endpoints and each command runs through the real `coolhand-node` services, so the query
 * string and the `live` object are asserted as the server would send and see them.
 *
 * The last block runs the same commands against a real server and needs COOLHAND_LIVE_BASE_URL and
 * COOLHAND_LIVE_API_KEY (a private key) in the environment; without them it is skipped.
 */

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
    seen.push({
      url: new URL(req.url ?? '/', 'http://127.0.0.1'),
      apiKey: req.headers['x-api-key'] as string | undefined,
    });
    const r = reply ?? { status: 200, body: [], headers: {} };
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

const pageHeaders = { 'X-Page': '1', 'X-Per-Page': '25', 'X-Total-Count': '1', 'X-Total-Pages': '1' };
const listBody = [{ id: 'exp_1', key: 'checkout-copy', name: 'Shorter checkout copy', status: 'running' }];

describe('experiment commands over a real HTTP transport', () => {
  let home: TmpHome;
  let server: FakeServer;
  let jsonSpy: jest.SpyInstance;
  let infoSpy: jest.SpyInstance;

  const jsonOut = (): Array<{ ok: boolean; result?: unknown }> => jsonSpy.mock.calls.map(([payload]) => payload);
  const infoOut = (): string => infoSpy.mock.calls.map(([msg]) => msg).join('\n');

  beforeEach(async () => {
    home = await createTmpHome();
    server = await startFakeCoolhand();
    jsonSpy = jest.spyOn(logger, 'json').mockImplementation(() => {});
    infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => {});
    await upsertClient({
      client_id: 'client-1',
      client_name: 'Test Client',
      api_key: 'pub_key_123',
      private_key: 'priv_key_123',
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

  test('list-experiments --search sends q with the private key, beside the other filters', async () => {
    server.respond(200, listBody, pageHeaders);
    expect(await runListExperiments({ search: 'checkout', status: 'running', perPage: 10 })).toBe(0);
    expect(server.seen[0].url.pathname).toBe('/api/v2/experiments');
    expect(server.seen[0].url.searchParams.get('q')).toBe('checkout');
    expect(server.seen[0].url.searchParams.get('status')).toBe('running');
    expect(server.seen[0].url.searchParams.get('per')).toBe('10');
    expect(server.seen[0].apiKey).toBe('priv_key_123');
  });

  test('list-experiments without --search sends no q', async () => {
    server.respond(200, listBody, pageHeaders);
    await runListExperiments({});
    expect(server.seen[0].url.searchParams.has('q')).toBe(false);
  });

  test('get-experiment prints each arm\'s live stats and --json returns them as the server sent them', async () => {
    server.respond(200, experimentDetail);
    expect(await runGetExperiment({ id: 'exp_1' })).toBe(0);
    const text = infoOut();
    expect(text).toContain('Live as of 2026-12-09T12:00:00Z: 120 calls, 3 failed');
    expect(text).toContain('Latency: 70 counted, mean 840 ms');

    expect(await runGetExperiment({ id: 'exp_1', json: true })).toBe(0);
    expect(jsonOut()[0]).toEqual({ ok: true, result: experimentDetail });
  });

  test('get-experiment-by-key keeps null live stats null in --json and prints them as n/a', async () => {
    const nullStat = { n: 0, total: null, mean: null, coverage: null };
    const detail = {
      ...experimentDetail,
      arms: [
        {
          ...experimentDetail.arms[0],
          live: {
            as_of: '2026-12-09T12:00:00Z',
            exposures: null,
            first_exposure_at: null,
            latest_exposure_at: null,
            calls: 0,
            failures: 0,
            cost: nullStat,
            latency_ms: nullStat,
          },
        },
      ],
    };
    server.respond(200, detail);
    expect(await runByKey({ key: 'checkout-copy' })).toBe(0);
    expect(server.seen[0].url.pathname).toBe('/api/v2/experiments/by_key/checkout-copy');
    expect(infoOut()).toContain('Cost: 0 counted, mean n/a, total n/a, coverage n/a');

    expect(await runByKey({ key: 'checkout-copy', json: true })).toBe(0);
    expect(jsonOut()[0]).toEqual({ ok: true, result: detail });
  });

  test('list-experiments --json passes list items through with no live object', async () => {
    server.respond(200, listBody, pageHeaders);
    await runListExperiments({ json: true });
    const result = jsonOut()[0].result as { experiments: typeof listBody };
    expect(result.experiments[0]).not.toHaveProperty('arms');
    expect(JSON.stringify(result)).not.toContain('live');
  });

  test('search-logs sends experiment_key and experiment_arm, alone or together', async () => {
    server.respond(200, [], pageHeaders);
    expect(await runSearchLogs({ experimentKey: 'checkout-copy', experimentArm: 'short' })).toBe(0);
    expect(server.seen[0].url.pathname).toBe('/api/v2/llm_request_logs');
    expect(server.seen[0].url.searchParams.get('experiment_key')).toBe('checkout-copy');
    expect(server.seen[0].url.searchParams.get('experiment_arm')).toBe('short');

    await runSearchLogs({ experimentArm: 'short' });
    expect(server.seen[1].url.searchParams.get('experiment_arm')).toBe('short');
    expect(server.seen[1].url.searchParams.has('experiment_key')).toBe(false);

    await runSearchLogs({});
    expect(server.seen[2].url.searchParams.has('experiment_key')).toBe(false);
    expect(server.seen[2].url.searchParams.has('experiment_arm')).toBe(false);
  });
});

const liveBaseUrl = process.env.COOLHAND_LIVE_BASE_URL ?? '';
const livePrivateKey = process.env.COOLHAND_LIVE_API_KEY ?? '';
const describeLive = liveBaseUrl && livePrivateKey ? describe : describe.skip;

describeLive('experiment commands against a real server (COOLHAND_LIVE_BASE_URL, COOLHAND_LIVE_API_KEY)', () => {
  let home: TmpHome;
  let jsonSpy: jest.SpyInstance;

  const lastJson = (): { ok: boolean; result: Record<string, unknown> } =>
    jsonSpy.mock.calls[jsonSpy.mock.calls.length - 1][0];

  beforeEach(async () => {
    home = await createTmpHome();
    jsonSpy = jest.spyOn(logger, 'json').mockImplementation(() => {});
    jest.spyOn(logger, 'info').mockImplementation(() => {});
    await upsertClient({
      client_id: 'live-client',
      client_name: 'Live Client',
      api_key: 'unused',
      private_key: livePrivateKey,
      base_url: liveBaseUrl,
      saved_at: new Date().toISOString(),
    });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await home.cleanup();
  });

  test('list-experiments --search is accepted, and its items carry no live object', async () => {
    expect(await runListExperiments({ search: 'a', json: true })).toBe(0);
    const { experiments } = lastJson().result as { experiments: Array<Record<string, unknown>> };
    for (const experiment of experiments) {
      expect(experiment).not.toHaveProperty('arms');
    }
  });

  test('get-experiment returns a live object on every arm, when the client has an experiment', async () => {
    expect(await runListExperiments({ perPage: 1, json: true })).toBe(0);
    const { experiments } = lastJson().result as { experiments: Array<{ id: string }> };
    if (experiments.length === 0) {
      return;
    }
    expect(await runGetExperiment({ id: experiments[0].id, json: true })).toBe(0);
    const { arms } = lastJson().result as { arms: Array<{ live: { calls: number; cost: { n: number } } }> };
    for (const arm of arms) {
      expect(typeof arm.live.calls).toBe('number');
      expect(typeof arm.live.cost.n).toBe('number');
    }
  });

  test('search-logs accepts the experiment filters', async () => {
    expect(await runSearchLogs({ experimentKey: 'no-such-experiment', experimentArm: 'x', perPage: 1, json: true })).toBe(0);
    expect((lastJson().result as { logs: unknown[] }).logs).toEqual([]);
  });
});
