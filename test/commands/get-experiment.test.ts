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
import { evaluatedExperiment, experimentDetail } from '../fixtures/experiment.js';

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

  test('says when text output masks a value that looks like an API key', async () => {
    const key = `release-${'a1'.repeat(20)}`;
    mockGetExperiment.mockResolvedValue({ ...experimentDetail, key });
    expect(await output(() => run({ id: 'exp_1' }))).toContain('use --json for the exact values');
    mockGetExperiment.mockResolvedValue(experimentDetail);
    expect(await output(() => run({ id: 'exp_1' }))).not.toContain('use --json for the exact values');
  });

  test('emits a JSON envelope with --json', async () => {
    const spy = jest.spyOn(logger, 'json');
    expect(await run({ id: 'exp_1', json: true })).toBe(0);
    expect(spy).toHaveBeenCalledWith({ ok: true, result: experimentDetail });
    spy.mockRestore();
  });

  test('prints the statistical guide of an evaluated experiment in place of raw JSON', async () => {
    mockGetExperiment.mockResolvedValue(evaluatedExperiment);
    const text = await output(() => run({ id: 'yepkmpms9kgv' }));
    expect(text).toContain('Window: 2026-12-04T14:02:30Z → 2026-12-09T14:02:31Z');
    expect(text).toContain('correctness_pass_rate (primary metric, higher is better)');
    expect(text).not.toContain('"metrics"');
    expect(text).not.toContain('REDACTED');
  });

  test('--json passes the server body through unchanged, fields the CLI does not know included', async () => {
    const body = { ...evaluatedExperiment, assessment: { opinion: 'keep_running' } };
    mockGetExperiment.mockResolvedValue(body);
    const spy = jest.spyOn(logger, 'json');
    expect(await run({ id: 'yepkmpms9kgv', json: true })).toBe(0);
    expect(spy).toHaveBeenCalledWith({ ok: true, result: body });
    spy.mockRestore();
  });

  test('a status-only response (public key in the private slot) is an error, not a crash', async () => {
    const statusOnly = Object.fromEntries(
      Object.entries(experimentDetail).filter(([k]) => !['arms', 'revisions', 'result'].includes(k))
    );
    mockGetExperimentByKey.mockResolvedValue(statusOnly);
    const text = await output(() => runByKey({ key: 'checkout-copy' }));
    expect(text).toContain('status-only view');
    expect(text).toContain("Run 'coolhand login --scope private' to store one.");
    expect(text).not.toContain('was rejected');
    expect(text).toContain('[EXPERIMENT_ERROR]');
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
      message: 'No experiment with key "nope" for this client (or the stored key isn\'t a private key).',
    });
    spy.mockRestore();
  });

  test('a key coolhand-node refuses before sending points at get-experiment <id>', async () => {
    mockGetExperimentByKey.mockRejectedValue(
      new Error('getExperimentByKey: key must not contain "//" (got: "a//b")')
    );
    const text = await output(() => runByKey({ key: 'a//b' }));
    expect(text).toBe(
      'Error: Key "a//b" can\'t be looked up by key (key must not contain "//"); use coolhand get-experiment <id> [EXPERIMENT_ERROR]'
    );
  });

  test('a key the server could not hold is reported as INVALID_ARGS', async () => {
    mockGetExperimentByKey.mockRejectedValue(
      new Error('getExperimentByKey: key must not have leading or trailing whitespace (got: " exp")')
    );
    const spy = jest.spyOn(logger, 'json');
    expect(await runByKey({ key: ' exp', json: true })).toBe(1);
    expect(spy).toHaveBeenCalledWith({
      ok: false,
      error: 'INVALID_ARGS',
      message: '" exp" is not a valid experiment key (key must not have leading or trailing whitespace)',
    });
    spy.mockRestore();
  });
});
