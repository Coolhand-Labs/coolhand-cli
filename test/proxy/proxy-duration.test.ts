import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AddressInfo } from 'node:net';
import { pathToFileURL } from 'node:url';

/**
 * The proxy measuring a real delayed call end to end: the built proxy (real mockttp, which Jest
 * cannot load in-process, hence the child) sits in front of an upstream that answers after a deliberate
 * delay, and a fake Coolhand ingest endpoint records what the proxy submits. Runs `dist/`, which
 * `pnpm install` builds (the `prepare` script) and `pnpm run build` rebuilds; skipped when it is missing.
 */
const DIST = path.join(__dirname, '..', '..', 'dist');
const PROXY_MODULE = path.join(DIST, 'proxy', 'proxy.js');
const CERTS_MODULE = path.join(DIST, 'proxy', 'certs.js');
const maybe = existsSync(PROXY_MODULE) ? describe : describe.skip;

jest.setTimeout(60_000);

const DELAY_MS = 300;
/** The host the proxy sees; the child resolves it to the loopback upstream. */
const API_HOST = 'api.anthropic.com';

// Starts the proxy and prints its port; stops it when stdin closes. `dns.lookup` is pointed at the
// loopback upstream for API_HOST only, so the URL matches a known provider pattern without any network.
const CHILD_SCRIPT = `
import dns from 'node:dns';
import { startProxy } from ${JSON.stringify(pathToFileURL(PROXY_MODULE).href)};
import { getOrCreateCA } from ${JSON.stringify(pathToFileURL(CERTS_MODULE).href)};
const realLookup = dns.lookup;
dns.lookup = (host, options, cb) => {
  if (typeof options === 'function') { cb = options; options = {}; }
  if (host === ${JSON.stringify(API_HOST)}) {
    return options && options.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4);
  }
  return realLookup(host, options, cb);
};
const ca = await getOrCreateCA(process.env.CERT_DIR);
const proxy = await startProxy(ca, { apiKey: 'test-key', apiEndpoint: process.env.INGEST_URL, silent: true });
process.stdout.write('PORT ' + proxy.port + '\\n');
process.stdin.resume();
process.stdin.on('end', async () => { await proxy.stop(); process.exit(0); });
`;

// Sends one absolute-URI request through the proxy and prints `{ status, body }` as JSON.
const CLIENT_SCRIPT = `
import http from 'node:http';
const target = new URL(process.env.TARGET_URL);
const req = http.request(
  { host: '127.0.0.1', port: Number(process.env.PROXY_PORT), path: target.href, headers: { host: target.host } },
  (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => process.stdout.write(JSON.stringify({ status: res.statusCode, body: Buffer.concat(chunks).toString() })));
  }
);
req.on('error', (e) => { process.stderr.write(String(e)); process.exit(1); });
req.end();
`;

interface Submitted {
  status_code: number;
  url: string;
  duration_ms?: number;
}

maybe('proxy request duration (built proxy, delayed upstream)', () => {
  let dir: string;
  let upstream: http.Server;
  let upstreamPort: number;
  let ingest: http.Server;
  let submitted: Submitted[];
  let child: ChildProcess;
  let proxyPort: number;

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ch-proxy-duration-'));
    submitted = [];

    upstream = http.createServer((req, res) => {
      const json = { 'content-type': 'application/json' };
      if (req.url === '/v1/fast') {
        res.writeHead(200, json).end('{"id":"msg_fast"}');
      } else if (req.url === '/v1/slow') {
        setTimeout(() => res.writeHead(200, json).end('{"id":"msg_slow"}'), DELAY_MS);
      } else if (req.url === '/v1/error') {
        setTimeout(() => res.writeHead(500, json).end('{"error":"boom"}'), DELAY_MS);
      } else if (req.url === '/v1/stream') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('data: first\n\n');
        setTimeout(() => res.end('data: last\n\n'), DELAY_MS);
      } else {
        res.writeHead(404).end();
      }
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    upstreamPort = (upstream.address() as AddressInfo).port;

    ingest = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        submitted.push(JSON.parse(Buffer.concat(chunks).toString()).llm_request_log.raw_request);
        res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
      });
    });
    await new Promise<void>((resolve) => ingest.listen(0, '127.0.0.1', resolve));
    const ingestPort = (ingest.address() as AddressInfo).port;

    child = spawn(process.execPath, ['--input-type=module', '-e', CHILD_SCRIPT], {
      env: { ...process.env, CERT_DIR: path.join(dir, 'certs'), INGEST_URL: `http://127.0.0.1:${ingestPort}/api/v2/llm_request_logs` },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let childStderr = '';
    child.stderr!.setEncoding('utf8').on('data', (c) => (childStderr += c));
    proxyPort = await new Promise<number>((resolve, reject) => {
      let out = '';
      child.stdout!.setEncoding('utf8').on('data', (c) => {
        out += c;
        const m = out.match(/PORT (\d+)/);
        if (m) { resolve(Number(m[1])); }
      });
      child.on('exit', () => reject(new Error(`proxy child exited early: ${childStderr}`)));
    });
  });

  afterAll(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
      child.stdin!.end();
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([exited, new Promise((resolve) => { timer = setTimeout(resolve, 5000); })]);
      clearTimeout(timer);
      child.kill();
    }
    upstream?.closeAllConnections?.();
    await new Promise<void>((resolve) => (upstream ? upstream.close(() => resolve()) : resolve()));
    await new Promise<void>((resolve) => (ingest ? ingest.close(() => resolve()) : resolve()));
    await fs.rm(dir, { recursive: true, force: true });
  });

  beforeEach(() => {
    submitted.length = 0;
  });

  // The request runs in a child process, not through this file's `http.request`. A Jest worker shares
  // the real `http` module across test files, and every `new Coolhand()` in an earlier file (the
  // flush-pending integration test, for one) patches `http.request` for good. For a URL on a known
  // provider host that leftover patch runs against a monitoring instance Jest has already soft-deleted
  // and overflows the stack (`RangeError: Maximum call stack size exceeded` in `Reflect.set`), which
  // depends on which files share the worker, so it showed up on one CI Node version only.
  function viaProxy(urlPath: string): Promise<{ status: number; body: string }> {
    return new Promise((resolve, reject) => {
      const client = spawn(process.execPath, ['--input-type=module', '-e', CLIENT_SCRIPT], {
        env: { ...process.env, PROXY_PORT: String(proxyPort), TARGET_URL: `http://${API_HOST}:${upstreamPort}${urlPath}` },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      let err = '';
      client.stdout!.setEncoding('utf8').on('data', (c) => (out += c));
      client.stderr!.setEncoding('utf8').on('data', (c) => (err += c));
      client.on('error', reject);
      client.on('close', (code) => {
        if (code !== 0) { return reject(new Error(`request client exited ${code}: ${err}`)); }
        resolve(JSON.parse(out));
      });
    });
  }

  async function submittedLog(): Promise<Submitted> {
    const deadline = Date.now() + 10_000;
    while (submitted.length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(submitted).toHaveLength(1);
    return submitted[0];
  }

  test('submits a plausible duration_ms for a delayed successful response', async () => {
    expect((await viaProxy('/v1/slow')).status).toBe(200);

    const log = await submittedLog();
    expect(log.duration_ms).toBeGreaterThanOrEqual(DELAY_MS * 0.8);
    expect(log.duration_ms).toBeLessThan(DELAY_MS + 5000);
  });

  test('submits the real elapsed time for an error response, never 0', async () => {
    expect((await viaProxy('/v1/error')).status).toBe(500);

    const log = await submittedLog();
    expect(log.status_code).toBe(500);
    expect(log.duration_ms).toBeGreaterThanOrEqual(DELAY_MS * 0.8);
    expect(log.duration_ms).toBeLessThan(DELAY_MS + 5000);
  });

  test('measures a streamed response to the end of the stream, not to the first chunk', async () => {
    expect((await viaProxy('/v1/stream')).body).toContain('data: last');

    const log = await submittedLog();
    expect(log.duration_ms).toBeGreaterThanOrEqual(DELAY_MS * 0.8);
    expect(log.duration_ms).toBeLessThan(DELAY_MS + 5000);
  });

  test('an immediate response reports a duration under the delay', async () => {
    await viaProxy('/v1/fast');

    const log = await submittedLog();
    expect(log.duration_ms).toBeLessThan(DELAY_MS);
  });
});
