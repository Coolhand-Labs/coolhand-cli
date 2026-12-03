import { execFileSync, spawn } from 'child_process';
import http from 'http';
import { AddressInfo } from 'net';
import { existsSync, promises as fs, readdirSync, statSync } from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * `coolhand inbox` as the built binary, the way a SessionStart hook runs it: one process per session
 * start, state carried between processes only by the cache on disk, the background refresh a real
 * detached process, and a local server standing in for Coolhand. Needs `npm run build` first (the
 * verify gate does that); skipped otherwise.
 */
const BIN = path.join(__dirname, '..', '..', 'dist', 'bin.js');
const maybe = existsSync(BIN) ? describe : describe.skip;

// Help goes through the whole CLI (about 2 s of imports on a slow machine) and waitFor allows up to 10 s.
jest.setTimeout(30_000);

function sourceNewerThanBuild(dir = path.join(__dirname, '..', '..', 'src')): string[] {
  const built = statSync(BIN).mtimeMs;
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourceNewerThanBuild(full);
    }
    return entry.name.endsWith('.ts') && statSync(full).mtimeMs > built ? [path.relative(path.join(__dirname, '..', '..'), full)] : [];
  });
}

interface Request {
  url: string;
  apiKey: string | undefined;
}

async function startServer(status: number, body: object): Promise<{ url: string; requests: Request[]; close(): Promise<void> }> {
  const requests: Request[] = [];
  const server = http.createServer((req, res) => {
    requests.push({ url: req.url ?? '', apiKey: req.headers['x-api-key'] as string | undefined });
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    close: () => new Promise<void>((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}

function runBinary(args: string[], env: Record<string, string>, cwd?: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    // stdin is a pipe, as it is for a hook (Claude Code writes the hook payload to it).
    const child = spawn(process.execPath, [BIN, ...args], { env, cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => (stdout += c));
    child.stderr.on('data', (c) => (stderr += c));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end('{}');
  });
}

async function waitFor(check: () => Promise<boolean>, what: string): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (await check()) {
      return;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timed out waiting for ${what}`);
}

maybe('inbox, as the built binary run once per session start', () => {
  let dir: string;
  let config: string;
  let server: Awaited<ReturnType<typeof startServer>>;
  const answer = { matching: 2, high_impact: 1, unmapped: 3, stale_assigned: 1 };

  const env = (): Record<string, string> => {
    const base = { ...process.env } as Record<string, string>;
    delete base.COOLHAND_PRIVATE_KEY;
    delete base.COOLHAND_CLIENT_ID;
    return { ...base, COOLHAND_CONFIG_DIR: config };
  };
  const cacheFiles = async (): Promise<string[]> => fs.readdir(path.join(config, 'cache', 'inbox')).catch(() => []);
  const hasAnswer = async (): Promise<boolean> => {
    // The refresh writes through a dot-prefixed temporary file and renames it; only the renamed file is the cache entry,
    // and a listing taken mid-write must not trip over the temporary one.
    const [file] = (await cacheFiles()).filter((name) => !name.startsWith('.') && !name.endsWith('.tmp'));
    if (file === undefined) {
      return false;
    }
    try {
      return 'counts' in JSON.parse(await fs.readFile(path.join(config, 'cache', 'inbox', file), 'utf8'));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return false;
      }
      throw err;
    }
  };

  async function storeClient(): Promise<void> {
    await fs.writeFile(
      path.join(config, 'config.json'),
      JSON.stringify({
        version: 1,
        default_client_id: 'acme',
        clients: { acme: { client_id: 'acme', client_name: 'Acme', api_key: 'pub-key', private_key: 'priv-key', base_url: server.url } },
      })
    );
  }

  it('is testing a build that matches the source (run `npm run build` if this fails)', () => {
    expect(sourceNewerThanBuild()).toEqual([]);
  });

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ch-inbox-'));
    config = path.join(dir, 'config');
    await fs.mkdir(config);
    server = await startServer(200, answer);
  });
  afterEach(async () => {
    await server.close();
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('is silent cold, fills the cache in the background, then prints the SessionStart JSON from the cache', async () => {
    await storeClient();
    const repo = path.join(dir, 'repo');
    await fs.mkdir(repo);
    execFileSync('git', ['init', '-q'], { cwd: repo });
    execFileSync('git', ['remote', 'add', 'origin', 'https://user:secret@github.com/Acme/api.git'], { cwd: repo });
    const args = ['inbox', '--repo-auto', '--hook-output', 'claude'];

    const cold = await runBinary(args, env(), repo);
    expect({ code: cold.code, stdout: cold.stdout, stderr: cold.stderr }).toEqual({ code: 0, stdout: '', stderr: '' });

    await waitFor(hasAnswer, 'the background refresh to fill the cache');
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0].apiKey).toBe('priv-key');
    // Only the normalized remote: no credentials, scheme, path on disk or anything else.
    expect(server.requests[0].url).toBe('/api/v2/optimizations/inbox?repo=github.com%2FAcme%2Fapi');

    const warm = await runBinary(args, env(), repo);
    expect(warm.code).toBe(0);
    expect(warm.stderr).toBe('');
    // stdout is the hook JSON and nothing else.
    expect(warm.stdout).toBe(`${JSON.stringify(JSON.parse(warm.stdout))}\n`);
    expect(JSON.parse(warm.stdout)).toEqual({
      hookSpecificOutput: {
        hookEventName: 'SessionStart',
        additionalContext: '2 Coolhand optimizations apply to this repo (1 high impact, 1 assigned and stale), 3 not yet matched to a repo. Run the coolhand-triage skill.',
      },
    });
    expect(server.requests).toHaveLength(1); // fresh cache: no second request
  });

  it('prints the plain line by default, and for another spelling of the same remote', async () => {
    await storeClient();
    await runBinary(['inbox', '--repo', 'git@github.com:acme/api.git'], env());
    await waitFor(hasAnswer, 'the background refresh to fill the cache');

    const warm = await runBinary(['inbox', '--repo', 'https://github.com/acme/api'], env());
    expect(warm.stdout).toBe('2 Coolhand optimizations apply to this repo (1 high impact, 1 assigned and stale), 3 not yet matched to a repo. Run the coolhand-triage skill.\n');
  });

  const silent = (r: { code: number | null; stdout: string; stderr: string }) => ({ code: r.code, stdout: r.stdout, stderr: r.stderr });
  const logged = async (): Promise<string> => fs.readFile(path.join(config, 'capture-turns', 'hook.log'), 'utf8').catch(() => '');

  it('is silent and exits 0 when no client is configured', async () => {
    const first = await runBinary(['inbox', '--repo', 'github.com/acme/api'], env());
    expect(silent(first)).toEqual({ code: 0, stdout: '', stderr: '' });
    await waitFor(async () => (await logged()).includes('inbox failed: No client selected'), 'the failure to be logged');
    expect(server.requests).toHaveLength(0);
    expect(await cacheFiles()).toEqual([]);
  });

  it('is silent and exits 0 when the server fails, and retries only after the interval', async () => {
    await server.close();
    server = await startServer(500, { error: 'boom' });
    await storeClient();

    const first = await runBinary(['inbox', '--repo', 'github.com/acme/api'], env());
    expect(silent(first)).toEqual({ code: 0, stdout: '', stderr: '' });
    await waitFor(async () => (await logged()).includes('inbox refresh failed: server answered HTTP 500'), 'the failure to be logged');

    const second = await runBinary(['inbox', '--repo', 'github.com/acme/api'], env());
    expect(silent(second)).toEqual({ code: 0, stdout: '', stderr: '' });
    await new Promise((r) => setTimeout(r, 300));
    expect(server.requests).toHaveLength(1);
  });

  it('outside a git repository: silent, exit 0', async () => {
    await storeClient();
    const r = await runBinary(['inbox', '--repo-auto'], env(), dir);
    expect(silent(r)).toEqual({ code: 0, stdout: '', stderr: '' });
    await waitFor(async () => (await logged()).includes("inbox failed: no 'origin' remote here"), 'the failure to be logged');
    expect(server.requests).toHaveLength(0);
    expect(await cacheFiles()).toEqual([]);
  });

  it('through the regular CLI (after a leading global flag) parses the arguments that follow the command', async () => {
    const r = await runBinary(['--json', 'inbox', '--hook-output', 'xml'], env());
    expect(silent(r)).toEqual({ code: 0, stdout: '', stderr: '' });
    const log = await logged();
    expect(log).toMatch(/inbox: --hook-output must be one of/);
    expect(log).not.toMatch(/does not take inbox/);
  });

  it('prints help for a person, through the regular CLI', async () => {
    for (const args of [['inbox', '--help'], ['help', 'inbox']]) {
      const r = await runBinary(args, env());
      expect(r.code).toBe(0);
      expect(r.stdout + r.stderr).toMatch(/coolhand inbox \[--repo REMOTE/);
    }
  });
});
