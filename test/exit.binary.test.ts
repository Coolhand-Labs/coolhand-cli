import { spawn } from 'child_process';
import http from 'http';
import { AddressInfo } from 'net';
import { pathToFileURL } from 'url';
import { existsSync, promises as fs, readdirSync, statSync } from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * Large output through a pipe, as the built binary. `process.exit` used to drop whatever a pipe had
 * not taken yet, so a `--json` reply over the 64 KB pipe buffer reached a reader cut off. Runs `dist/`,
 * which `pnpm install` builds (the `prepare` script) and `pnpm run build` rebuilds; skipped when it is missing.
 */
const DIST = path.join(__dirname, '..', 'dist');
const BIN = path.join(DIST, 'bin.js');
const maybe = existsSync(BIN) ? describe : describe.skip;

jest.setTimeout(30_000);

/** Source files edited after dist/bin.js was built: the binary under test would not be the code in the repo. */
function sourceNewerThanBuild(dir = path.join(__dirname, '..', 'src')): string[] {
  const built = statSync(BIN).mtimeMs;
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourceNewerThanBuild(full);
    }
    return entry.name.endsWith('.ts') && statSync(full).mtimeMs > built ? [path.relative(path.join(__dirname, '..'), full)] : [];
  });
}

interface Result {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Runs `node args...` with piped stdio; `readerDelayMs` is how long the reader waits before it reads anything. */
function runNode(args: string[], env: Record<string, string>, readerDelayMs = 0): Promise<Result> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (c) => (stdout += c));
    child.stderr.setEncoding('utf8').on('data', (c) => (stderr += c));
    if (readerDelayMs > 0) {
      child.stdout.pause();
      child.stderr.pause();
      setTimeout(() => {
        child.stdout.resume();
        child.stderr.resume();
      }, readerDelayMs);
    }
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

maybe('output larger than the pipe buffer, as the built binary', () => {
  let dir: string;
  let server: http.Server;
  let baseUrl: string;
  const bigBody = `# Big\n\n${'0123456789abcdef'.repeat(20_000)}`; // 320 KB

  const env = (): Record<string, string> => {
    const base = { ...process.env } as Record<string, string>;
    for (const key of ['COOLHAND_PRIVATE_KEY', 'COOLHAND_API_KEY', 'COOLHAND_CLIENT_ID']) {
      delete base[key];
    }
    return { ...base, COOLHAND_CONFIG_DIR: dir, COOLHAND_NO_NOTICE: '1' };
  };
  const article = (): string[] => ['get-help-article', 'big', '--json', '--base-url', baseUrl];

  it('is testing a build that matches the source (run `pnpm run build` if this fails)', () => {
    expect(sourceNewerThanBuild()).toEqual([]);
  });

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ch-exit-'));
    server = http.createServer((req, res) => {
      const found = req.url?.endsWith('/big');
      res.writeHead(found ? 200 : 404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(found ? { slug: 'big', title: 'Big', tags: [], body: bigBody } : { error: 'not found' }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('prints the whole --json reply to a pipe and exits 0', async () => {
    const { code, stdout } = await runNode([BIN, ...article()], env());
    expect(code).toBe(0);
    expect(stdout.length).toBeGreaterThan(300_000);
    expect(JSON.parse(stdout)).toEqual({ ok: true, result: expect.objectContaining({ slug: 'big', body: bigBody }) });
  });

  it('prints the whole reply to a reader that starts late', async () => {
    const { code, stdout } = await runNode([BIN, ...article()], env(), 1000);
    expect(code).toBe(0);
    expect(JSON.parse(stdout).result.body).toBe(bigBody);
  });

  it('keeps the exit code of a failing command', async () => {
    const { code, stdout } = await runNode([BIN, 'get-help-article', 'missing', '--json', '--base-url', baseUrl], env());
    expect(code).toBe(1);
    expect(JSON.parse(stdout)).toEqual({ ok: false, error: 'HELP_CENTER_ERROR', message: expect.any(String) });
  });

  it('keeps the exit code of an unknown command, with its help on stderr', async () => {
    const { code, stdout, stderr } = await runNode([BIN, 'no-such-command'], env());
    expect({ code, stdout }).toEqual({ code: 1, stdout: '' });
    expect(stderr).toContain('Unknown command: no-such-command');
  });

  it('exits 0 with nothing on stderr when the reader of a large --json reply is already gone', async () => {
    const child = spawn(process.execPath, [BIN, ...article()], { env: env(), stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (c) => (stderr += c));
    child.stdout.destroy();
    const code = await new Promise((resolve) => child.on('close', resolve));
    expect({ code, stderr }).toEqual({ code: 0, stderr: '' });
  });

  describe('exitAfterFlush', () => {
    // Writes 300 KB to each stream and exits the way bin.ts does (no error listeners of its own).
    const exitWith = (code: number): string[] => [
      '--input-type=module',
      '-e',
      `import { exitAfterFlush } from ${JSON.stringify(pathToFileURL(path.join(DIST, 'exit.js')).href)};
       process.stdout.write('o'.repeat(300000));
       process.stderr.write('e'.repeat(300000));
       exitAfterFlush(${code});`,
    ];

    it.each([0, 1, 2, 130])('exits %i with stdout and stderr fully written', async (expected) => {
      const { code, stdout, stderr } = await runNode(exitWith(expected), env(), 500);
      expect({ code, stdout: stdout.length, stderr: stderr.length }).toEqual({ code: expected, stdout: 300_000, stderr: 300_000 });
    });

    it.each(['stdout', 'stderr'] as const)('exits without an unhandled error when the %s reader is already gone', async (gone) => {
      const child = spawn(process.execPath, exitWith(2), { env: env(), stdio: ['ignore', 'pipe', 'pipe'] });
      const alive = gone === 'stdout' ? child.stderr : child.stdout;
      let seen = 0;
      alive.on('data', (c: Buffer) => (seen += c.length));
      child[gone].destroy();
      const code = await new Promise((resolve) => child.on('close', resolve));
      // An unhandled EPIPE would exit 1; the stream that is still open gets all of its output.
      expect(code).toBe(2);
      expect(seen).toBe(300_000);
    });
  });
});
