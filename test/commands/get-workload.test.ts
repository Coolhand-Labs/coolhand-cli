// Variables consumed inside the jest.mock factory must be prefixed with `mock` (jest hoisting
// rule) AND declared before any import statement.
const mockGetWorkload = jest.fn();

jest.mock('../../src/api/workload-client.js', () => ({
  getWorkloadClient: jest.fn().mockResolvedValue({ getWorkload: mockGetWorkload }),
  mapWorkloadHttpError: jest.fn((err) => err),
}));

import { run } from '../../src/commands/get-workload.js';
import { getWorkloadClient, mapWorkloadHttpError } from '../../src/api/workload-client.js';

const workload = { id: 'wl-1', name: 'My Workload', template_count: 2, log_count: 10 };

describe('get-workload command', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getWorkloadClient as jest.Mock).mockResolvedValue({ getWorkload: mockGetWorkload });
    mockGetWorkload.mockReset().mockResolvedValue(workload);
  });

  test('calls getWorkload with the id', async () => {
    const code = await run({ id: 'wl-1' });
    expect(code).toBe(0);
    expect(mockGetWorkload).toHaveBeenCalledWith('wl-1');
  });

  test('prints the workload as JSON', async () => {
    const { logger } = await import('../../src/logger.js');
    const spy = jest.spyOn(logger, 'info');
    await run({ id: 'wl-1' });
    expect(spy).toHaveBeenCalledWith(JSON.stringify(workload, null, 2));
    spy.mockRestore();
  });

  test('routes SDK errors through mapWorkloadHttpError and exits non-zero', async () => {
    const { CliError } = await import('../../src/errors.js');
    const mapped = new CliError('WORKLOAD_ERROR', 'Workload not found');
    mockGetWorkload.mockRejectedValue(new Error('404'));
    (mapWorkloadHttpError as jest.Mock).mockReturnValueOnce(mapped);
    const { logger } = await import('../../src/logger.js');
    const spy = jest.spyOn(logger, 'info');
    const code = await run({ id: 'bad-id' });
    expect(mapWorkloadHttpError).toHaveBeenCalledWith(expect.objectContaining({ message: '404' }));
    expect(code).not.toBe(0);
    expect(spy).toHaveBeenCalledWith('Error: Workload not found [WORKLOAD_ERROR]');
    spy.mockRestore();
  });

  test('--json flag exits 0 on success and wraps the workload in the ok envelope', async () => {
    const { logger } = await import('../../src/logger.js');
    const spy = jest.spyOn(logger, 'json');
    const code = await run({ id: 'wl-1', json: true });
    expect(code).toBe(0);
    expect(spy).toHaveBeenCalledWith({ ok: true, result: workload });
    spy.mockRestore();
  });

  test('--json flag exits non-zero on error', async () => {
    const { CliError } = await import('../../src/errors.js');
    mockGetWorkload.mockRejectedValue(new Error('x'));
    (mapWorkloadHttpError as jest.Mock).mockReturnValueOnce(new CliError('WORKLOAD_ERROR', 'Not found'));
    const { logger } = await import('../../src/logger.js');
    const spy = jest.spyOn(logger, 'json');
    const code = await run({ id: 'bad-id', json: true });
    expect(code).not.toBe(0);
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ ok: false, error: 'WORKLOAD_ERROR' }));
    spy.mockRestore();
  });

  test('forwards --client-id to getWorkloadClient', async () => {
    const code = await run({ id: 'wl-1', clientId: 'my-client' });
    expect(code).toBe(0);
    expect(getWorkloadClient).toHaveBeenCalledWith({ clientId: 'my-client' });
  });
});
