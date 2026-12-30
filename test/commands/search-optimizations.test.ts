import { run } from '../../src/commands/search-optimizations.js';

jest.mock('../../src/commands/mcp-call.js', () => ({
  mcpCall: jest.fn().mockResolvedValue([{ id: '1', title: 'Test' }]),
}));
import { mcpCall } from '../../src/commands/mcp-call.js';

describe('search-optimizations command', () => {
  beforeEach(() => {
    (mcpCall as jest.Mock).mockReset().mockResolvedValue([{ id: '1', title: 'Test' }]);
  });

  test('calls search_optimizations with no args when no flags given', async () => {
    const code = await run({});
    expect(code).toBe(0);
    expect(mcpCall).toHaveBeenCalledWith('search_optimizations', {}, { clientId: undefined });
  });

  test('passes provided filter flags as args', async () => {
    const code = await run({ status: 'open', query: 'latency', json: true });
    expect(code).toBe(0);
    expect(mcpCall).toHaveBeenCalledWith('search_optimizations', {
      status: 'open',
      query: 'latency',
    }, { clientId: undefined });
  });

  test('sends --type as the optimization_type argument, not type', async () => {
    await run({ type: 'prompt' });
    const [, args] = (mcpCall as jest.Mock).mock.calls[0] as [string, Record<string, unknown>];
    expect(args).toEqual({ optimization_type: 'prompt' });
    expect(Object.keys(args)).not.toContain('type');
  });

  test('does not send from or to even if a caller passes them', async () => {
    await run({ daysBack: 7, from: '2024-01-01', to: '2024-02-01' } as never);
    const [, args] = (mcpCall as jest.Mock).mock.calls[0] as [string, Record<string, unknown>];
    expect(args).toEqual({ days_back: 7 });
  });

  // Guards against drift: every argument the command can send must be one the server accepts. The server
  // ignores (and logs) unknown arguments, so a stray key would otherwise fail silently. The list mirrors
  // the `search_optimizations` MCP tool in Coolhand-Labs/coolhand (app/mcp/tools/search_optimizations_tool.rb).
  test('only sends arguments the server search_optimizations tool accepts', async () => {
    const serverArguments = [
      'client_id', 'optimization_id', 'template_id', 'workload_id', 'status', 'optimization_type', 'category',
      'search', 'query', 'days_back', 'sort_by', 'page', 'per_page',
    ];
    await run({
      status: 'open',
      type: 'prompt',
      category: 'cost',
      query: 'latency',
      page: 2,
      perPage: 10,
      templateId: 't',
      workloadId: 'w',
      daysBack: 7,
      sortBy: 'impact_desc',
      clientId: 'c',
    });
    const [, args] = (mcpCall as jest.Mock).mock.calls[0] as [string, Record<string, unknown>];
    expect(Object.keys(args).length).toBeGreaterThan(0);
    for (const key of Object.keys(args)) {
      expect(serverArguments).toContain(key);
    }
  });

  test('omits undefined filter flags from args', async () => {
    await run({ type: 'prompt' });
    const [, args] = (mcpCall as jest.Mock).mock.calls[0] as [string, Record<string, unknown>];
    expect(args).toEqual({ optimization_type: 'prompt' });
    expect(Object.keys(args)).not.toContain('status');
    expect(Object.keys(args)).not.toContain('query');
  });

  test('passes page and per_page as numeric args', async () => {
    await run({ page: 2, perPage: 50 });
    const [, args] = (mcpCall as jest.Mock).mock.calls[0] as [string, Record<string, unknown>];
    expect(args).toEqual({ page: 2, per_page: 50 });
  });

  test('passes template_id and workload_id as args', async () => {
    await run({ templateId: 'tmpl-abc', workloadId: 'wl-xyz' });
    const [, args] = (mcpCall as jest.Mock).mock.calls[0] as [string, Record<string, unknown>];
    expect(args).toEqual({ template_id: 'tmpl-abc', workload_id: 'wl-xyz' });
  });

  test('passes days_back as numeric arg', async () => {
    await run({ daysBack: 14 });
    const [, args] = (mcpCall as jest.Mock).mock.calls[0] as [string, Record<string, unknown>];
    expect(args).toEqual({ days_back: 14 });
  });

  test('prints pagination hint from the nested pagination object', async () => {
    const paginatedResult = {
      optimizations: [{ id: '1' }],
      pagination: {
        current_page: 2, per_page: 20, total_count: 135, total_pages: 7, has_next_page: true, has_prev_page: true,
      },
      filters_applied: {},
    };
    (mcpCall as jest.Mock).mockResolvedValue(paginatedResult);
    const { logger } = await import('../../src/logger.js');
    const spy = jest.spyOn(logger, 'info');
    await run({});
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('Page 2 of 7 (135 total)'));
    spy.mockRestore();
  });

  test('computes total pages from total_count and per_page when total_pages is absent', async () => {
    (mcpCall as jest.Mock).mockResolvedValue({ optimizations: [], pagination: { current_page: 1, per_page: 50, total_count: 51 } });
    const { logger } = await import('../../src/logger.js');
    const spy = jest.spyOn(logger, 'info');
    await run({});
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('Page 1 of 2 (51 total)'));
    spy.mockRestore();
  });

  test('prints no pagination hint when the response has no pagination object', async () => {
    (mcpCall as jest.Mock).mockResolvedValue({ optimizations: [{ id: '1' }], total: 135, page: 2, per_page: 20 });
    const { logger } = await import('../../src/logger.js');
    const spy = jest.spyOn(logger, 'info');
    await run({});
    const calls = spy.mock.calls.map(([msg]) => msg);
    expect(calls.every((msg) => !msg.includes('Page'))).toBe(true);
    spy.mockRestore();
  });

  test('tolerates a null result without throwing', async () => {
    (mcpCall as jest.Mock).mockResolvedValue(null);
    await expect(run({})).resolves.toBe(0);
  });

  test('does not print pagination hint for plain array response', async () => {
    (mcpCall as jest.Mock).mockResolvedValue([{ id: '1' }]);
    const { logger } = await import('../../src/logger.js');
    const spy = jest.spyOn(logger, 'info');
    await run({});
    const calls = spy.mock.calls.map(([msg]) => msg);
    expect(calls.every((msg) => !msg.includes('Page'))).toBe(true);
    spy.mockRestore();
  });

  test('passes sort_by arg when sortBy flag given', async () => {
    await run({ sortBy: 'complexity_asc' });
    const [, args] = (mcpCall as jest.Mock).mock.calls[0] as [string, Record<string, unknown>];
    expect(args).toEqual({ sort_by: 'complexity_asc' });
  });

  test('omits sort_by when sortBy is undefined', async () => {
    await run({});
    const [, args] = (mcpCall as jest.Mock).mock.calls[0] as [string, Record<string, unknown>];
    expect(Object.keys(args)).not.toContain('sort_by');
  });

  test('returns non-zero exit on NO_PRIVATE_KEY error', async () => {
    const { CliError } = await import('../../src/errors.js');
    (mcpCall as jest.Mock).mockRejectedValue(
      new CliError('NO_PRIVATE_KEY', "No private key configured. Run 'coolhand login --scope private' first.")
    );
    const code = await run({});
    expect(code).not.toBe(0);
  });
});
