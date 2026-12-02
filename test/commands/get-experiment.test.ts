// Variables consumed inside the jest.mock factory must be prefixed with `mock` (jest hoisting
// rule) AND declared before any import statement.
const mockGetExperiment = jest.fn();
const mockGetExperimentByKey = jest.fn();

class MockHttpError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

jest.mock('coolhand-node', () => ({ HttpError: MockHttpError }));
jest.mock('../../src/api/template-client.js', () => ({
  ...jest.requireActual('../../src/api/template-client.js'),
  getTemplateClient: jest.fn(),
}));

import { HttpError } from 'coolhand-node';
import { run, runByKey } from '../../src/commands/get-experiment.js';
import { getTemplateClient } from '../../src/api/template-client.js';
import { logger } from '../../src/logger.js';
import { experimentDetail } from '../fixtures/experiment.js';

async function output(fn: () => Promise<unknown>): Promise<string> {
  const spy = jest.spyOn(logger, 'info');
  await fn();
  const text = spy.mock.calls.map(([msg]) => msg).join('\n');
  spy.mockRestore();
  return text;
}

describe('get-experiment command', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getTemplateClient as jest.Mock).mockResolvedValue({
      getExperiment: mockGetExperiment,
      getExperimentByKey: mockGetExperimentByKey,
    });
    mockGetExperiment.mockResolvedValue(experimentDetail);
    mockGetExperimentByKey.mockResolvedValue(experimentDetail);
  });

  test('fetches by hashid and prints the experiment', async () => {
    const text = await output(() => run({ id: 'exp_1', clientId: 'c1' }));
    expect(getTemplateClient).toHaveBeenCalledWith({ clientId: 'c1' });
    expect(mockGetExperiment).toHaveBeenCalledWith('exp_1');
    expect(text).toContain('Key: checkout-copy');
    expect(text).toContain('template tmpl_1');
  });

  test('emits a JSON envelope with --json', async () => {
    const spy = jest.spyOn(logger, 'json');
    expect(await run({ id: 'exp_1', json: true })).toBe(0);
    expect(spy).toHaveBeenCalledWith({ ok: true, result: experimentDetail });
    spy.mockRestore();
  });

  test('a 404 names the id', async () => {
    mockGetExperiment.mockRejectedValue(new HttpError('Experiment request failed (404): {}', 404));
    const text = await output(() => run({ id: 'exp_9' }));
    expect(text).toContain('Experiment "exp_9" not found');
    expect(text).toContain('[EXPERIMENT_ERROR]');
  });
});

describe('get-experiment-by-key command', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getTemplateClient as jest.Mock).mockResolvedValue({ getExperimentByKey: mockGetExperimentByKey });
    mockGetExperimentByKey.mockResolvedValue(experimentDetail);
  });

  test('passes the key to coolhand-node unencoded (it encodes it)', async () => {
    expect(await runByKey({ key: 'TicketTriage#call/haiku_is_enough' })).toBe(0);
    expect(mockGetExperimentByKey).toHaveBeenCalledWith('TicketTriage#call/haiku_is_enough');
  });

  test('a 404 names the key', async () => {
    mockGetExperimentByKey.mockRejectedValue(new HttpError('Experiment request failed (404): {}', 404));
    const spy = jest.spyOn(logger, 'json');
    expect(await runByKey({ key: 'nope', json: true })).toBe(1);
    expect(spy).toHaveBeenCalledWith({
      ok: false,
      error: 'EXPERIMENT_ERROR',
      message: 'No experiment with key "nope" for this client.',
    });
    spy.mockRestore();
  });

  test('a key coolhand-node refuses before sending is reported, not thrown', async () => {
    mockGetExperimentByKey.mockRejectedValue(new Error('getExperimentByKey: key must not contain "." or ".." path segments'));
    const text = await output(() => runByKey({ key: 'a/../b' }));
    expect(text).toContain('path segments');
    expect(text).toContain('[EXPERIMENT_ERROR]');
  });
});
