// Variables consumed inside the jest.mock factory must be prefixed with `mock` (jest hoisting
// rule) AND declared before any import statement.
const mockSearchWorkloads = jest.fn();

jest.mock('../../src/api/workload-client.js', () => ({
  getWorkloadClient: jest.fn().mockResolvedValue({ searchWorkloads: mockSearchWorkloads }),
  mapWorkloadHttpError: jest.fn((err) => err),
}));

import { run } from '../../src/commands/list-workloads.js';
import { getWorkloadClient, mapWorkloadHttpError } from '../../src/api/workload-client.js';

const pagination = {
  current_page: 1,
  per_page: 25,
  total_count: 1,
  total_pages: 1,
  has_next_page: false,
  has_prev_page: false,
};

const defaultResult = { workloads: [{ id: 'wl-1', name: 'My Workload' }], pagination };

async function captureInfo(fn: () => Promise<unknown>): Promise<string[]> {
  const { logger } = await import('../../src/logger.js');
  const spy = jest.spyOn(logger, 'info');
  await fn();
  const calls = spy.mock.calls.map(([msg]) => String(msg));
  spy.mockRestore();
  return calls;
}

describe('list-workloads command', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getWorkloadClient as jest.Mock).mockResolvedValue({ searchWorkloads: mockSearchWorkloads });
    mockSearchWorkloads.mockReset().mockResolvedValue(defaultResult);
  });

  test('calls searchWorkloads with empty params when no options given', async () => {
    const code = await run({});
    expect(code).toBe(0);
    expect(mockSearchWorkloads).toHaveBeenCalledWith({});
  });

  test('passes search as a param', async () => {
    await run({ search: 'prod' });
    expect(mockSearchWorkloads).toHaveBeenCalledWith({ search: 'prod' });
  });

  test('sends --per-page as `per`', async () => {
    await run({ page: 2, perPage: 50 });
    expect(mockSearchWorkloads).toHaveBeenCalledWith({ page: 2, per: 50 });
  });

  test('maps the include flags to their SDK params', async () => {
    await run({ includeArchived: true, includeSystem: true, includeTemplates: true });
    expect(mockSearchWorkloads).toHaveBeenCalledWith({
      includeArchived: true,
      includeSystem: true,
      includeTemplates: true,
    });
  });

  test('omits undefined flags from params', async () => {
    await run({ search: 'test' });
    const [params] = mockSearchWorkloads.mock.calls[0] as [Record<string, unknown>];
    expect(Object.keys(params)).toEqual(['search']);
  });

  test('forwards --client-id to getWorkloadClient', async () => {
    await run({ clientId: 'my-client' });
    expect(getWorkloadClient).toHaveBeenCalledWith({ clientId: 'my-client' });
  });

  test('prints the pagination hint from the REST pagination object', async () => {
    mockSearchWorkloads.mockResolvedValue({
      workloads: [],
      pagination: { ...pagination, current_page: 2, per_page: 25, total_count: 100, total_pages: 4 },
    });
    const calls = await captureInfo(() => run({}));
    expect(calls).toContain('Page 2 of 4 (100 total) — use --page N to navigate');
  });

  test('prints the result as JSON after the hint', async () => {
    const calls = await captureInfo(() => run({}));
    expect(calls[1]).toBe(JSON.stringify(defaultResult, null, 2));
  });

  test('renders templates array in workload output', async () => {
    const template = { id: 'tpl-1', name: 'My Template', status: 'active', user_prompt_pattern: 'optimize.*cost', system_prompt_pattern: null };
    mockSearchWorkloads.mockResolvedValue({ workloads: [{ id: 'wl-1', name: 'My Workload', templates: [template] }], pagination });
    const calls = await captureInfo(() => run({ includeTemplates: true }));
    expect(calls.join('\n')).toContain('user_prompt_pattern');
  });

  test('emits { workloads, pagination } inside the ok envelope when json flag set', async () => {
    const { logger } = await import('../../src/logger.js');
    const spy = jest.spyOn(logger, 'json');
    const code = await run({ json: true });
    expect(code).toBe(0);
    expect(spy).toHaveBeenCalledWith({ ok: true, result: defaultResult });
    spy.mockRestore();
  });

  test('routes SDK errors through mapWorkloadHttpError and exits non-zero', async () => {
    const { CliError } = await import('../../src/errors.js');
    const mapped = new CliError('WORKLOAD_ERROR', 'mapped');
    mockSearchWorkloads.mockRejectedValue(new Error('boom'));
    (mapWorkloadHttpError as jest.Mock).mockReturnValueOnce(mapped);
    const code = await run({});
    expect(mapWorkloadHttpError).toHaveBeenCalledWith(expect.objectContaining({ message: 'boom' }));
    expect(code).not.toBe(0);
  });

  test('returns non-zero exit when no private key is configured', async () => {
    const { CliError } = await import('../../src/errors.js');
    (getWorkloadClient as jest.Mock).mockRejectedValue(
      new CliError('NO_PRIVATE_KEY', "No private key configured. Run 'coolhand login --scope private' first.")
    );
    const code = await run({});
    expect(code).not.toBe(0);
  });

  test('emits JSON error when json flag set on CliError', async () => {
    const { CliError } = await import('../../src/errors.js');
    (mapWorkloadHttpError as jest.Mock).mockReturnValueOnce(new CliError('WORKLOAD_ERROR', 'something failed'));
    mockSearchWorkloads.mockRejectedValue(new Error('x'));
    const { logger } = await import('../../src/logger.js');
    const spy = jest.spyOn(logger, 'json');
    const code = await run({ json: true });
    expect(code).not.toBe(0);
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ ok: false, error: 'WORKLOAD_ERROR' }));
    spy.mockRestore();
  });
});
