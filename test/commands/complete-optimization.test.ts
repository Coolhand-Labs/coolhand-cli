import { run } from '../../src/commands/complete-optimization.js';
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

const completed = { success: true, optimization: { id: 'opt-1', status: 'completed' } };

describe('complete-optimization command', () => {
  beforeEach(() => {
    (mcpCall as jest.Mock).mockReset().mockResolvedValue(completed);
  });

  test('calls complete_optimization with id and note', async () => {
    const code = await run({ id: 'opt-1', note: 'Added the index' });
    expect(code).toBe(0);
    expect(mcpCall).toHaveBeenCalledWith(
      'complete_optimization',
      { id: 'opt-1', note: 'Added the index' },
      { clientId: undefined }
    );
  });

  test('sends pr_url when given', async () => {
    await run({ id: 'opt-1', note: 'Added the index', prUrl: 'https://example.com/pull/2' });
    expect(mcpCall).toHaveBeenCalledWith(
      'complete_optimization',
      { id: 'opt-1', note: 'Added the index', pr_url: 'https://example.com/pull/2' },
      { clientId: undefined }
    );
  });

  test('forwards --client-id', async () => {
    await run({ id: 'opt-1', note: 'n', clientId: 'acme' });
    expect(mcpCall).toHaveBeenCalledWith('complete_optimization', { id: 'opt-1', note: 'n' }, { clientId: 'acme' });
  });

  test('--json emits the result envelope', async () => {
    const spy = jest.spyOn(logger, 'json').mockImplementation(() => undefined);
    const code = await run({ id: 'opt-1', note: 'n', json: true });
    expect(code).toBe(0);
    expect(spy).toHaveBeenCalledWith({ ok: true, result: completed });
    spy.mockRestore();
  });

  test('text output confirms completion', async () => {
    const spy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    await run({ id: 'opt-1', note: 'n' });
    expect(spy).toHaveBeenCalledWith('Completed opt-1.');
    spy.mockRestore();
  });

  test('an unknown id exits non-zero with an error envelope', async () => {
    (mcpCall as jest.Mock).mockRejectedValue(new CliError('MCP_ERROR', 'Optimization not found'));
    const spy = jest.spyOn(logger, 'json').mockImplementation(() => undefined);
    const code = await run({ id: 'nope', note: 'n', json: true });
    expect(code).not.toBe(0);
    expect(spy).toHaveBeenCalledWith({ ok: false, error: 'MCP_ERROR', message: 'Optimization not found' });
    spy.mockRestore();
  });
});

describe('complete-optimization repo flags', () => {
  beforeEach(() => {
    (mcpCall as jest.Mock).mockReset().mockResolvedValue({ ok: true });
    (execFile as unknown as jest.Mock).mockReset();
  });

  test('--repo sends repo with credentials stripped and echoes it in --json', async () => {
    const spy = jest.spyOn(logger, 'json').mockImplementation(() => undefined);
    const code = await run({ ...{ id: 'opt-1', note: 'n' }, repo: 'https://user:pw@example.com/acme/app.git', json: true });
    expect(code).toBe(0);
    expect(mcpCall).toHaveBeenCalledWith(
      'complete_optimization',
      { ...{ id: 'opt-1', note: 'n' }, repo: 'https://example.com/acme/app.git' },
      { clientId: undefined }
    );
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ ok: true, repo: 'https://example.com/acme/app.git' }));
    spy.mockRestore();
  });

  test('--repo-auto reads the origin remote and sends it', async () => {
    (execFile as unknown as jest.Mock).mockImplementation((_cmd, _args, _opts, cb) => cb(null, 'git@github.com:acme/app.git\n'));
    await run({ ...{ id: 'opt-1', note: 'n' }, repoAuto: true });
    expect((mcpCall as jest.Mock).mock.calls[0][1]).toEqual({ ...{ id: 'opt-1', note: 'n' }, repo: 'git@github.com:acme/app.git' });
  });

  test('--repo-auto without an origin fails and sends nothing', async () => {
    (execFile as unknown as jest.Mock).mockImplementation((_cmd, _args, _opts, cb) => cb(new Error('no remote'), ''));
    const spy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    const code = await run({ ...{ id: 'opt-1', note: 'n' }, repoAuto: true });
    expect(code).not.toBe(0);
    expect(mcpCall).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  test('sends no repo and no repo key in --json without a flag', async () => {
    const spy = jest.spyOn(logger, 'json').mockImplementation(() => undefined);
    await run({ ...{ id: 'opt-1', note: 'n' }, json: true });
    expect((mcpCall as jest.Mock).mock.calls[0][1]).toEqual({ id: 'opt-1', note: 'n' });
    expect(spy.mock.calls[0][0]).not.toHaveProperty('repo');
    spy.mockRestore();
    expect(execFile).not.toHaveBeenCalled();
  });

  test('a generic server failure with a repo hints at an older server', async () => {
    (mcpCall as jest.Mock).mockRejectedValue(new CliError('MCP_ERROR', 'MCP error: Internal error'));
    const spy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    const code = await run({ ...{ id: 'opt-1', note: 'n' }, repo: 'git@github.com:acme/app.git' });
    expect(code).not.toBe(0);
    expect(spy.mock.calls.map(([m]) => m as string).join('\n')).toMatch(/predates repository mapping/);
    spy.mockRestore();
  });
});
