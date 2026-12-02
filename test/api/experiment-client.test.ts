class MockHttpError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

jest.mock('coolhand-node', () => ({
  HttpError: MockHttpError,
}));

import { experimentIdNotFound, mapExperimentHttpError } from '../../src/api/experiment-client.js';
import { PRIVATE_KEY_REJECTED } from '../../src/api/template-client.js';
import { HttpError } from 'coolhand-node';

describe('mapExperimentHttpError', () => {
  test('maps a 401 (including the public key) to a re-authenticate hint', () => {
    const err = mapExperimentHttpError(new HttpError('Unauthorized', 401), 'not found');
    expect(err.code).toBe('EXPERIMENT_ERROR');
    expect(err.message).toBe(PRIVATE_KEY_REJECTED);
  });

  test('maps a 404 to the caller-supplied not-found message', () => {
    const err = mapExperimentHttpError(new HttpError('Not Found', 404), experimentIdNotFound('exp_9'));
    expect(err.code).toBe('EXPERIMENT_ERROR');
    expect(err.message).toBe('Experiment "exp_9" not found (or does not belong to this client).');
  });

  test('a 404 on a collection route means the server has no experiments API', () => {
    expect(mapExperimentHttpError(new HttpError('Not Found', 404)).message).toBe(
      'This server has no experiments endpoint (404).'
    );
  });

  test("passes a 422's message through, keeping the server's field errors", () => {
    const message = 'Experiment request failed (422): {"errors":{"arms":["need exactly one champion"]}}';
    const err = mapExperimentHttpError(new HttpError(message, 422), 'not found');
    expect(err.code).toBe('EXPERIMENT_ERROR');
    expect(err.message).toBe(message);
  });

  test('maps a non-HttpError (network failure, or a key coolhand-node refuses) to a generic message', () => {
    const err = mapExperimentHttpError(new Error('getExperimentByKey: key must be a non-empty string'), 'x');
    expect(err.code).toBe('EXPERIMENT_ERROR');
    expect(err.message).toBe('Experiment request failed: getExperimentByKey: key must be a non-empty string');
  });
});
