// Variables consumed inside the jest.mock factory must be prefixed with `mock` (jest hoisting
// rule) AND declared before any import statement.
const mockRegisterExperiment = jest.fn();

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

import { HttpError, type RegisterExperimentParams } from 'coolhand-node';
import { run } from '../../src/commands/register-experiment.js';
import { getTemplateClient } from '../../src/api/template-client.js';
import { logger } from '../../src/logger.js';
import { experimentDetail } from '../fixtures/experiment.js';

const experiment: RegisterExperimentParams = {
  key: 'checkout-copy',
  name: 'Shorter checkout copy',
  evaluate_at: '2026-12-21T00:00:00Z',
  arms: [
    { key: 'control', role: 'champion', template_id: 'tmpl_1' },
    { key: 'short', role: 'challenger', name: 'Short copy' },
  ],
};

describe('register-experiment command', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getTemplateClient as jest.Mock).mockResolvedValue({ registerExperiment: mockRegisterExperiment });
    mockRegisterExperiment.mockResolvedValue(experimentDetail);
  });

  test('sends the experiment and prints what was registered, including the tag for a tagged arm', async () => {
    const spy = jest.spyOn(logger, 'info');
    expect(await run({ experiment, clientId: 'c1' })).toBe(0);
    expect(getTemplateClient).toHaveBeenCalledWith({ clientId: 'c1' });
    expect(mockRegisterExperiment).toHaveBeenCalledWith(experiment);
    const text = spy.mock.calls.map(([msg]) => msg).join('\n');
    expect(text).toContain('Registered experiment "checkout-copy".');
    expect(text).toContain('declared {"experiment":{"key":"checkout-copy","arm":"short"}}');
    spy.mockRestore();
  });

  test('emits a JSON envelope with --json', async () => {
    const spy = jest.spyOn(logger, 'json');
    await run({ experiment, json: true });
    expect(spy).toHaveBeenCalledWith({ ok: true, result: experimentDetail });
    spy.mockRestore();
  });

  test("a 422 reports the server's field errors", async () => {
    mockRegisterExperiment.mockRejectedValue(
      new HttpError('Experiment request failed (422): {"errors":{"key":["has already been taken"]}}', 422)
    );
    const spy = jest.spyOn(logger, 'json');
    expect(await run({ experiment, json: true })).toBe(1);
    expect(spy).toHaveBeenCalledWith({
      ok: false,
      error: 'EXPERIMENT_ERROR',
      message: expect.stringContaining('has already been taken'),
    });
    spy.mockRestore();
  });

  test('a null (dry-run) result is an error, not a silent success', async () => {
    mockRegisterExperiment.mockResolvedValue(null);
    const spy = jest.spyOn(logger, 'info');
    expect(await run({ experiment })).toBe(1);
    expect(spy.mock.calls.map(([msg]) => msg).join('\n')).toContain('was not registered');
    spy.mockRestore();
  });
});
