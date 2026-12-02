import { run } from '../../src/commands/close-optimization.js';

jest.mock('../../src/commands/mcp-call.js', () => ({
  mcpCall: jest.fn().mockResolvedValue({ ok: true }),
}));
import { mcpCall } from '../../src/commands/mcp-call.js';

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
