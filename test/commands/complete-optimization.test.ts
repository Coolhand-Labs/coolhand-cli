import { run } from '../../src/commands/complete-optimization.js';
import { CliError } from '../../src/errors.js';
import { logger } from '../../src/logger.js';

jest.mock('../../src/commands/mcp-call.js', () => ({
  mcpCall: jest.fn(),
}));
import { mcpCall } from '../../src/commands/mcp-call.js';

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
