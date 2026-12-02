import { run } from '../../src/commands/claim-optimization.js';
import { CliError } from '../../src/errors.js';
import { logger } from '../../src/logger.js';

jest.mock('../../src/commands/mcp-call.js', () => ({
  mcpCall: jest.fn(),
}));
import { mcpCall } from '../../src/commands/mcp-call.js';

jest.mock('child_process', () => ({
  execFile: jest.fn(),
}));
import { execFile } from 'child_process';

const claimed = {
  success: true,
  optimization: {
    id: 'opt-1',
    status: 'proposed',
    assignment: {
      assigned_to: { name: 'Dev Agent', type: 'agent' },
      assigned_at: '2026-12-02T10:00:00Z',
      days_ago: 0,
      stale: false,
      work_item_url: 'https://example.com/issues/7',
    },
  },
};

describe('claim-optimization command', () => {
  beforeEach(() => {
    (mcpCall as jest.Mock).mockReset().mockResolvedValue(claimed);
  });

  test('calls claim_optimization with just the id', async () => {
    const code = await run({ id: 'opt-1' });
    expect(code).toBe(0);
    expect(mcpCall).toHaveBeenCalledWith('claim_optimization', { id: 'opt-1' }, { clientId: undefined });
  });

  test('sends work_item_url when given', async () => {
    await run({ id: 'opt-1', workItemUrl: 'https://example.com/issues/7' });
    expect(mcpCall).toHaveBeenCalledWith(
      'claim_optimization',
      { id: 'opt-1', work_item_url: 'https://example.com/issues/7' },
      { clientId: undefined }
    );
  });

  test('forwards --client-id', async () => {
    await run({ id: 'opt-1', clientId: 'acme' });
    expect(mcpCall).toHaveBeenCalledWith('claim_optimization', { id: 'opt-1' }, { clientId: 'acme' });
  });

  test('--json emits the result envelope', async () => {
    const spy = jest.spyOn(logger, 'json').mockImplementation(() => undefined);
    const code = await run({ id: 'opt-1', json: true });
    expect(code).toBe(0);
    expect(spy).toHaveBeenCalledWith({ ok: true, result: claimed });
    spy.mockRestore();
  });

  test('text output names the assignee and the work item', async () => {
    const spy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    await run({ id: 'opt-1' });
    const out = spy.mock.calls.map(([msg]) => msg as string).join('\n');
    expect(out).toContain('Claimed opt-1: assigned to Dev Agent today (work item: https://example.com/issues/7).');
    expect(out).toContain('complete-optimization opt-1');
    spy.mockRestore();
  });

  test('an unknown id exits non-zero with an error envelope', async () => {
    (mcpCall as jest.Mock).mockRejectedValue(new CliError('MCP_ERROR', 'Optimization not found'));
    const spy = jest.spyOn(logger, 'json').mockImplementation(() => undefined);
    const code = await run({ id: 'nope', json: true });
    expect(code).not.toBe(0);
    expect(spy).toHaveBeenCalledWith({ ok: false, error: 'MCP_ERROR', message: 'Optimization not found' });
    spy.mockRestore();
  });

  test('a server error in text mode prints the message and exits non-zero', async () => {
    (mcpCall as jest.Mock).mockRejectedValue(new CliError('MCP_ERROR', 'Only a proposed optimization can be claimed'));
    const spy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    const code = await run({ id: 'opt-1' });
    expect(code).not.toBe(0);
    expect(spy).toHaveBeenCalledWith('Error: Only a proposed optimization can be claimed [MCP_ERROR]');
    spy.mockRestore();
  });
});

describe('claim-optimization repo flags', () => {
  beforeEach(() => {
    (mcpCall as jest.Mock).mockReset().mockResolvedValue({ ok: true });
    (execFile as unknown as jest.Mock).mockReset();
  });

  test('--repo sends repo with credentials stripped and echoes it in --json', async () => {
    const spy = jest.spyOn(logger, 'json').mockImplementation(() => undefined);
    const code = await run({ ...{ id: 'opt-1' }, repo: 'https://user:pw@example.com/acme/app.git', json: true });
    expect(code).toBe(0);
    expect(mcpCall).toHaveBeenCalledWith(
      'claim_optimization',
      { ...{ id: 'opt-1' }, repo: 'https://example.com/acme/app.git' },
      { clientId: undefined }
    );
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ ok: true, repo: 'https://example.com/acme/app.git' }));
    spy.mockRestore();
  });

  test('the follow-up commands it suggests repeat the repo flag', async () => {
    (execFile as unknown as jest.Mock).mockImplementation((_cmd, _args, _opts, cb) => cb(null, 'git@github.com:acme/app.git\n'));
    const spy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    await run({ id: 'opt-1', repoAuto: true });
    const out = spy.mock.calls.map(([m]) => m as string).join('\n');
    expect(out).toContain('complete-optimization opt-1 --repo-auto --note');
    expect(out).toContain('close-optimization opt-1 --repo-auto --reason-code');
    spy.mockRestore();
  });

  test('--repo-auto reads the origin remote and sends it', async () => {
    (execFile as unknown as jest.Mock).mockImplementation((_cmd, _args, _opts, cb) => cb(null, 'git@github.com:acme/app.git\n'));
    await run({ ...{ id: 'opt-1' }, repoAuto: true });
    expect((mcpCall as jest.Mock).mock.calls[0][1]).toEqual({ ...{ id: 'opt-1' }, repo: 'git@github.com:acme/app.git' });
  });

  test('--repo-auto without an origin fails and sends nothing', async () => {
    (execFile as unknown as jest.Mock).mockImplementation((_cmd, _args, _opts, cb) => cb(new Error('no remote'), ''));
    const spy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    const code = await run({ ...{ id: 'opt-1' }, repoAuto: true });
    expect(code).not.toBe(0);
    expect(mcpCall).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  test('sends no repo and no repo key in --json without a flag', async () => {
    const spy = jest.spyOn(logger, 'json').mockImplementation(() => undefined);
    await run({ ...{ id: 'opt-1' }, json: true });
    expect((mcpCall as jest.Mock).mock.calls[0][1]).toEqual({ id: 'opt-1' });
    expect(spy.mock.calls[0][0]).not.toHaveProperty('repo');
    spy.mockRestore();
    expect(execFile).not.toHaveBeenCalled();
  });

  test('a generic server failure with a repo hints at an older server', async () => {
    (mcpCall as jest.Mock).mockRejectedValue(new CliError('MCP_ERROR', 'MCP error: Internal error'));
    const spy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    const code = await run({ ...{ id: 'opt-1' }, repo: 'git@github.com:acme/app.git' });
    expect(code).not.toBe(0);
    expect(spy.mock.calls.map(([m]) => m as string).join('\n')).toMatch(/predates repository mapping/);
    spy.mockRestore();
  });
});
