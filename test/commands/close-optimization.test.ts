import { logger } from '../../src/logger.js';
import { CliError } from '../../src/errors.js';
import { run } from '../../src/commands/close-optimization.js';

jest.mock('../../src/commands/mcp-call.js', () => ({
  mcpCall: jest.fn().mockResolvedValue({ ok: true }),
}));
import { mcpCall } from '../../src/commands/mcp-call.js';

jest.mock('child_process', () => ({
  execFile: jest.fn(),
}));
import { execFile } from 'child_process';

describe('close-optimization command', () => {
  beforeEach(() => {
    (mcpCall as jest.Mock).mockReset().mockResolvedValue({ ok: true });
  });

  test('calls close_optimization with id, reason_code and the note as explanation', async () => {
    const code = await run({ id: 'opt-1', reasonCode: 'already_done', reason: 'shipped' });
    expect(code).toBe(0);
    expect(mcpCall).toHaveBeenCalledWith('close_optimization', {
      id: 'opt-1',
      reason_code: 'already_done',
      explanation: 'shipped',
    }, { clientId: undefined });
  });

  test('omits the explanation when no note is given', async () => {
    await run({ id: 'opt-1', reasonCode: 'not_now' });
    const [, args] = (mcpCall as jest.Mock).mock.calls[0] as [string, Record<string, unknown>];
    expect(args).toEqual({ id: 'opt-1', reason_code: 'not_now' });
  });

  test('returns non-zero exit on MCP_ERROR', async () => {
    const { CliError } = await import('../../src/errors.js');
    (mcpCall as jest.Mock).mockRejectedValue(new CliError('MCP_ERROR', 'Not found'));
    const code = await run({ id: 'opt-1', reasonCode: 'other', reason: 'done' });
    expect(code).not.toBe(0);
  });

  test('--json flag emits the result envelope', async () => {
    const { logger } = await import('../../src/logger.js');
    const spy = jest.spyOn(logger, 'json').mockImplementation(() => undefined);
    const code = await run({ id: 'opt-1', reasonCode: 'other', json: true });
    expect(code).toBe(0);
    expect(spy).toHaveBeenCalledWith({ ok: true, result: { ok: true } });
    spy.mockRestore();
  });

  test('--json flag emits an error envelope when the server rejects the reason code', async () => {
    const { CliError } = await import('../../src/errors.js');
    const { logger } = await import('../../src/logger.js');
    (mcpCall as jest.Mock).mockRejectedValue(new CliError('MCP_ERROR', 'reason_code is required and must be one of: other'));
    const spy = jest.spyOn(logger, 'json').mockImplementation(() => undefined);
    const code = await run({ id: 'opt-1', reasonCode: 'bogus', json: true });
    expect(code).not.toBe(0);
    expect(spy).toHaveBeenCalledWith({ ok: false, error: 'MCP_ERROR', message: expect.stringContaining('must be one of') });
    spy.mockRestore();
  });

  test('forwards --client-id to mcpCall', async () => {
    const code = await run({ id: 'opt-1', reasonCode: 'other', reason: 'shipped', clientId: 'my-client' });
    expect(code).toBe(0);
    expect(mcpCall).toHaveBeenCalledWith('close_optimization', {
      id: 'opt-1',
      reason_code: 'other',
      explanation: 'shipped',
    }, { clientId: 'my-client' });
  });
});

describe('close-optimization repo flags', () => {
  beforeEach(() => {
    (mcpCall as jest.Mock).mockReset().mockResolvedValue({ ok: true });
    (execFile as unknown as jest.Mock).mockReset();
  });

  test('--repo sends repo with credentials stripped and echoes it in --json', async () => {
    const spy = jest.spyOn(logger, 'json').mockImplementation(() => undefined);
    const code = await run({ ...{ id: 'opt-1', reasonCode: 'not_relevant' }, repo: 'https://user:pw@example.com/acme/app.git', json: true });
    expect(code).toBe(0);
    expect(mcpCall).toHaveBeenCalledWith(
      'close_optimization',
      { ...{ id: 'opt-1', reason_code: 'not_relevant' }, repo: 'https://example.com/acme/app.git' },
      { clientId: undefined }
    );
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ ok: true, repo: 'https://example.com/acme/app.git' }));
    spy.mockRestore();
  });

  test('--repo-auto reads the origin remote and sends it', async () => {
    (execFile as unknown as jest.Mock).mockImplementation((_cmd, _args, _opts, cb) => cb(null, 'git@github.com:acme/app.git\n'));
    await run({ ...{ id: 'opt-1', reasonCode: 'not_relevant' }, repoAuto: true });
    expect((mcpCall as jest.Mock).mock.calls[0][1]).toEqual({ ...{ id: 'opt-1', reason_code: 'not_relevant' }, repo: 'git@github.com:acme/app.git' });
  });

  test('--repo-auto without an origin fails and sends nothing', async () => {
    (execFile as unknown as jest.Mock).mockImplementation((_cmd, _args, _opts, cb) => cb(new Error('no remote'), ''));
    const spy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    const code = await run({ ...{ id: 'opt-1', reasonCode: 'not_relevant' }, repoAuto: true });
    expect(code).not.toBe(0);
    expect(mcpCall).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  test('sends no repo and no repo key in --json without a flag', async () => {
    const spy = jest.spyOn(logger, 'json').mockImplementation(() => undefined);
    await run({ ...{ id: 'opt-1', reasonCode: 'not_relevant' }, json: true });
    expect((mcpCall as jest.Mock).mock.calls[0][1]).toEqual({ id: 'opt-1', reason_code: 'not_relevant' });
    expect(spy.mock.calls[0][0]).not.toHaveProperty('repo');
    spy.mockRestore();
    expect(execFile).not.toHaveBeenCalled();
  });

  test('a generic server failure with a repo hints at an older server', async () => {
    (mcpCall as jest.Mock).mockRejectedValue(new CliError('MCP_ERROR', 'MCP error: Internal error'));
    const spy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    const code = await run({ ...{ id: 'opt-1', reasonCode: 'not_relevant' }, repo: 'git@github.com:acme/app.git' });
    expect(code).not.toBe(0);
    expect(spy.mock.calls.map(([m]) => m as string).join('\n')).toMatch(/predates repository mapping/);
    spy.mockRestore();
  });
});

describe('close-optimization outcome', () => {
  const repo = 'git@github.com:acme/app.git';
  const rejected = {
    success: true,
    optimization: { id: 'opt-1', title: 'T', status: 'proposed', optimization_thesis: 'x', rejected_for_repo: 'github.com/acme/app' },
  };
  const dismissed = {
    success: true,
    optimization: { id: 'opt-1', status: 'dismissed', reason_code: 'not_relevant', dismissed_by: 'a@b.c', dismissed_at: '2026-12-10T00:00:00Z' },
  };
  let info: jest.SpyInstance;
  let json: jest.SpyInstance;
  const printed = () => info.mock.calls.map(([m]) => m as string).join('\n');

  beforeEach(() => {
    (mcpCall as jest.Mock).mockReset();
    info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    json = jest.spyOn(logger, 'json').mockImplementation(() => undefined);
  });

  afterEach(() => {
    info.mockRestore();
    json.mockRestore();
  });

  test('a repo-scoped rejection says it is rejected for the repo, still proposed, and how to close client-wide', async () => {
    (mcpCall as jest.Mock).mockResolvedValue(rejected);
    const code = await run({ id: 'opt-1', reasonCode: 'not_relevant', repo });
    expect(code).toBe(0);
    const out = printed();
    expect(out).toContain('Rejected for github.com/acme/app; still proposed for your other repositories.');
    expect(out).toContain('close-optimization opt-1 --reason-code <code> (without --repo/--repo-auto)');
    expect(out).not.toMatch(/dismissed|reason_code"|dismissed_by|dismissed_at/i);
  });

  test('--json adds rejected_for_repo and passes the server result through', async () => {
    (mcpCall as jest.Mock).mockResolvedValue(rejected);
    await run({ id: 'opt-1', reasonCode: 'not_relevant', repo, json: true });
    expect(json).toHaveBeenCalledWith({ ok: true, result: rejected, repo, rejected_for_repo: 'github.com/acme/app' });
  });

  test('an older server that dismisses client-wide keeps the plain result in text', async () => {
    (mcpCall as jest.Mock).mockResolvedValue(dismissed);
    await run({ id: 'opt-1', reasonCode: 'not_relevant', repo });
    expect(printed()).toContain(JSON.stringify(dismissed, null, 2));
    expect(printed()).toContain(`Repo sent: ${repo}`);
    expect(printed()).not.toContain('Rejected for');
  });

  test('an older server keeps the plain --json envelope without rejected_for_repo', async () => {
    (mcpCall as jest.Mock).mockResolvedValue(dismissed);
    await run({ id: 'opt-1', reasonCode: 'not_relevant', repo, json: true });
    expect(json).toHaveBeenCalledWith({ ok: true, result: dismissed, repo });
    expect(json.mock.calls[0][0]).not.toHaveProperty('rejected_for_repo');
  });

  test('a dismissal without a repo is unchanged', async () => {
    (mcpCall as jest.Mock).mockResolvedValue(dismissed);
    await run({ id: 'opt-1', reasonCode: 'other' });
    expect(printed()).toBe(JSON.stringify(dismissed, null, 2));
  });
});
