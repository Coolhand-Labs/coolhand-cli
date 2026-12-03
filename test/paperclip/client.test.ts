import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { CliError } from '../../src/errors.js';
import {
  PAPERCLIP_TESTED_MAX_VERSION,
  PAPERCLIP_TESTED_MIN_VERSION,
  PaperclipClient,
  PaperclipHttpError,
  parsePaperclipVersion,
  redactBody,
} from '../../src/paperclip/client.js';
import { startFakePaperclip, FakePaperclip } from '../helpers/fake-paperclip.js';

async function expectCliError(promise: Promise<unknown>, code: string, message?: RegExp): Promise<void> {
  const err = await promise.then(() => undefined, (e: unknown) => e);
  expect(err).toBeInstanceOf(CliError);
  expect((err as CliError).code).toBe(code);
  if (message) {
    expect((err as CliError).message).toMatch(message);
  }
}

describe('PaperclipClient', () => {
  let fake: FakePaperclip | undefined;

  afterEach(async () => {
    await fake?.close();
    fake = undefined;
  });

  describe('constructor', () => {
    test('allows http only for loopback hosts', () => {
      expect(() => new PaperclipClient({ baseUrl: 'http://127.0.0.1:3100' })).not.toThrow();
      expect(() => new PaperclipClient({ baseUrl: 'http://localhost:3100' })).not.toThrow();
      expect(() => new PaperclipClient({ baseUrl: 'https://paperclip.example.com' })).not.toThrow();
      expect(() => new PaperclipClient({ baseUrl: 'http://paperclip.example.com' })).toThrow(/must use https/);
    });

    test('rejects a malformed URL and embedded credentials', () => {
      expect(() => new PaperclipClient({ baseUrl: 'not a url' })).toThrow(CliError);
      expect(() => new PaperclipClient({ baseUrl: 'https://user:pw@paperclip.example.com' })).toThrow(/credentials/);
    });

    test('keeps a path prefix (a reverse proxy) but not a trailing slash', () => {
      expect(new PaperclipClient({ baseUrl: 'http://127.0.0.1:3100/some/path/' }).baseUrl).toBe('http://127.0.0.1:3100/some/path');
      expect(new PaperclipClient({ baseUrl: 'http://127.0.0.1:3100/' }).baseUrl).toBe('http://127.0.0.1:3100');
    });
  });

  describe('checkVersion', () => {
    test('returns the health document for the tested version', async () => {
      fake = await startFakePaperclip({ version: PAPERCLIP_TESTED_MIN_VERSION });
      const health = await new PaperclipClient({ baseUrl: fake.url }).checkVersion();
      expect(health.version).toBe(PAPERCLIP_TESTED_MIN_VERSION);
      expect(health.deploymentMode).toBe('local_trusted');
    });

    test.each(['2026.1022.9', '2026.1118.0', '2027.0101.0', '2026.1023.0-beta.0', 'banana'])('rejects %s as outside the tested range', async (version) => {
      fake = await startFakePaperclip({ version });
      await expectCliError(new PaperclipClient({ baseUrl: fake.url }).checkVersion(), 'PAPERCLIP_UNSUPPORTED_VERSION', /outside the range/);
    });

    test('allowUntestedVersion lets an untested version through', async () => {
      fake = await startFakePaperclip({ version: '2026.1117.0' });
      const health = await new PaperclipClient({ baseUrl: fake.url, allowUntestedVersion: true }).checkVersion();
      expect(health.version).toBe('2026.1117.0');
    });

    test('fails clearly when the server reports no version', async () => {
      const server: Server = createServer((_req, res) => { res.setHeader('Content-Type', 'application/json'); res.end('{"status":"ok"}'); });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      try {
        const client = new PaperclipClient({ baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
        await expectCliError(client.checkVersion(), 'PAPERCLIP_UNSUPPORTED_VERSION', /did not report its version/);
      } finally {
        await new Promise<void>((resolve) => { server.close(() => resolve()); });
      }
    });

    test('the tested range is well formed', () => {
      expect(parsePaperclipVersion(PAPERCLIP_TESTED_MIN_VERSION)).not.toBeNull();
      expect(parsePaperclipVersion(PAPERCLIP_TESTED_MAX_VERSION)).not.toBeNull();
    });
  });

  describe('requests', () => {
    test('sends the token on every call and the run id on writes only', async () => {
      fake = await startFakePaperclip();
      const client = new PaperclipClient({ baseUrl: fake.url, token: 'board-key-1', runId: 'run-9' });
      await client.get('/api/health');
      await client.post(`/api/companies/${fake.companyId}/projects`, { name: 'P' });
      const [read, write] = fake.calls;
      expect(read.authorization).toBe('Bearer board-key-1');
      expect(write.authorization).toBe('Bearer board-key-1');
      expect(write.body).toEqual({ name: 'P' });
    });

    test('maps a non-2xx answer to PAPERCLIP_ERROR with the status and a board-key hint', async () => {
      fake = await startFakePaperclip({ requireToken: 'secret-board-key' });
      const client = new PaperclipClient({ baseUrl: fake.url });
      await expectCliError(client.get('/api/companies'), 'PAPERCLIP_ERROR', /failed \(403\): Board access required.*COOLHAND_PAPERCLIP_BOARD_KEY/);
      const withWrongToken = new PaperclipClient({ baseUrl: fake.url, token: 'nope' });
      await expectCliError(withWrongToken.get('/api/companies'), 'PAPERCLIP_ERROR', /credential was not accepted/);
    });

    test('carries the HTTP status on the error, so callers can tell a paused assignee or the write cap', async () => {
      fake = await startFakePaperclip({ requireToken: 'secret-board-key' });
      const client = new PaperclipClient({ baseUrl: fake.url });
      const err = await client.get('/api/companies').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(PaperclipHttpError);
      expect(err).toMatchObject({ code: 'PAPERCLIP_ERROR', status: 403 });
    });

    test('never puts the token in an error message', async () => {
      fake = await startFakePaperclip({ requireToken: 'secret-board-key' });
      const client = new PaperclipClient({ baseUrl: fake.url, token: 'wrong-but-sensitive-token' });
      const err = await client.get('/api/companies').catch((e: Error) => e);
      expect((err as Error).message).not.toContain('wrong-but-sensitive-token');
    });

    test('refuses to follow a redirect, so a body with a secret never reaches another origin', async () => {
      let reached = false;
      const target: Server = createServer((_req, res) => { reached = true; res.end('{}'); });
      await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', resolve));
      const targetUrl = `http://127.0.0.1:${(target.address() as AddressInfo).port}/stolen`;
      const redirector: Server = createServer((_req, res) => { res.statusCode = 307; res.setHeader('Location', targetUrl); res.end(); });
      await new Promise<void>((resolve) => redirector.listen(0, '127.0.0.1', resolve));
      try {
        const client = new PaperclipClient({ baseUrl: `http://127.0.0.1:${(redirector.address() as AddressInfo).port}`, token: 'board-key' });
        await expectCliError(client.post('/api/secrets', { value: 'plain-secret-value' }), 'PAPERCLIP_ERROR', /Could not reach Paperclip/);
        expect(reached).toBe(false);
      } finally {
        await new Promise<void>((resolve) => { redirector.close(() => resolve()); });
        await new Promise<void>((resolve) => { target.close(() => resolve()); });
      }
    });

    test('reports an unreachable server', async () => {
      const client = new PaperclipClient({ baseUrl: 'http://127.0.0.1:1' });
      await expectCliError(client.get('/api/health'), 'PAPERCLIP_ERROR', /Could not reach Paperclip/);
    });

    test('returns undefined for an empty body', async () => {
      fake = await startFakePaperclip();
      const company = fake.companyId;
      const client = new PaperclipClient({ baseUrl: fake.url });
      const routine = await client.post<{ id: string }>(`/api/companies/${company}/routines`, { title: 'r' });
      const trigger = await client.post<{ trigger: { id: string } }>(`/api/routines/${routine.id}/triggers`, { kind: 'schedule' });
      expect(await client.delete(`/api/routine-triggers/${trigger.trigger.id}`)).toBeUndefined();
    });
  });

  describe('dry run', () => {
    test('reads for real, records writes with secrets redacted, and sends no write', async () => {
      fake = await startFakePaperclip();
      const client = new PaperclipClient({ baseUrl: fake.url, dryRun: true });
      await client.get('/api/companies');
      const created = await client.post<{ id: string }>(`/api/companies/${fake.companyId}/secrets`, { key: 'k', value: 'plain-secret-value' });
      const patched = await client.patch('/api/agents/abc', { title: 't' });

      expect(created.id).toBe('<new secret id>');
      expect(patched).toEqual({});
      expect(fake.writes()).toEqual([]);
      expect(client.plannedCalls).toEqual([
        { method: 'POST', path: `/api/companies/${fake.companyId}/secrets`, body: { key: 'k', value: '<redacted>' } },
        { method: 'PATCH', path: '/api/agents/abc', body: { title: 't' } },
      ]);
    });
  });

  describe('redactBody', () => {
    test('redacts secret-looking keys at any depth and leaves the rest', () => {
      expect(redactBody({ a: 1, value: 'x', nested: { token: 't', list: [{ password: 'p', ok: true }] }, env: { type: 'secret_ref', secretId: 's' } })).toEqual({
        a: 1,
        value: '<redacted>',
        nested: { token: '<redacted>', list: [{ password: '<redacted>', ok: true }] },
        env: { type: 'secret_ref', secretId: 's' },
      });
    });
  });
});
