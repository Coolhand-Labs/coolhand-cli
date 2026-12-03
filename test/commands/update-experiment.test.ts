// Variables consumed inside the jest.mock factory must be prefixed with `mock` (jest hoisting
// rule) AND declared before any import statement.
const mockUpdateExperiment = jest.fn();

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
import { run } from '../../src/commands/update-experiment.js';
import { getTemplateClient } from '../../src/api/template-client.js';
import { logger } from '../../src/logger.js';
import { experimentDetail } from '../fixtures/experiment.js';

const concluded = { ...experimentDetail, status: 'concluded' as const, ended_at: '2026-12-02T00:00:00Z' };

describe('update-experiment command', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getTemplateClient as jest.Mock).mockResolvedValue({ updateExperiment: mockUpdateExperiment });
    mockUpdateExperiment.mockResolvedValue(concluded);
  });

  test('sends the id and changes, then prints the updated experiment', async () => {
    const spy = jest.spyOn(logger, 'info');
    expect(await run({ id: 'exp_1', changes: { status: 'concluded' }, clientId: 'c1' })).toBe(0);
    expect(getTemplateClient).toHaveBeenCalledWith({ clientId: 'c1' });
    expect(mockUpdateExperiment).toHaveBeenCalledWith('exp_1', { status: 'concluded' });
    const text = spy.mock.calls.map(([msg]) => msg).join('\n');
    expect(text).toContain('Updated experiment "checkout-copy".');
    expect(text).toContain('Status: concluded');
    expect(text).toContain('Ended: 2026-12-02T00:00:00Z');
    spy.mockRestore();
  });

  test('emits a JSON envelope with --json', async () => {
    const spy = jest.spyOn(logger, 'json');
    await run({ id: 'exp_1', changes: { name: 'x' }, json: true });
    expect(spy).toHaveBeenCalledWith({ ok: true, result: concluded });
    spy.mockRestore();
  });

  test("reopening an ended test surfaces the server's 422", async () => {
    mockUpdateExperiment.mockRejectedValue(
      new HttpError('Experiment request failed (422): {"errors":{"status":["can\'t be reopened"]}}', 422)
    );
    const spy = jest.spyOn(logger, 'info');
    expect(await run({ id: 'exp_1', changes: { evaluate_at: '2027-01-01' } })).toBe(1);
    expect(spy.mock.calls.map(([msg]) => msg).join('\n')).toContain("can't be reopened");
    spy.mockRestore();
  });

  test('a 404 names the id', async () => {
    mockUpdateExperiment.mockRejectedValue(new HttpError('Experiment request failed (404): {}', 404));
    const spy = jest.spyOn(logger, 'info');
    expect(await run({ id: 'exp_9', changes: { name: 'x' } })).toBe(1);
    expect(spy.mock.calls.map(([msg]) => msg).join('\n')).toContain('Experiment "exp_9" not found');
    spy.mockRestore();
  });

  test('a null (dry-run) result is an error, not a silent success', async () => {
    mockUpdateExperiment.mockResolvedValue(null);
    expect(await run({ id: 'exp_1', changes: { name: 'x' } })).toBe(1);
  });
});
