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

import { experimentIdNotFound, mapExperimentByKeyError, mapExperimentHttpError } from '../../src/api/experiment-client.js';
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

  test('maps a non-HttpError (e.g. a network failure) to a generic message', () => {
    const err = mapExperimentHttpError(new TypeError('fetch failed'), 'x');
    expect(err.code).toBe('EXPERIMENT_ERROR');
    expect(err.message).toBe('Experiment request failed: fetch failed');
  });
});

describe('mapExperimentByKeyError', () => {
  test('a key coolhand-node refuses before sending points at get-experiment <id>', () => {
    const err = mapExperimentByKeyError(
      new Error('getExperimentByKey: key must not contain "." or ".." path segments (got: "a/../b")'),
      'a/../b'
    );
    expect(err.code).toBe('EXPERIMENT_ERROR');
    expect(err.message).toBe(
      'Key "a/../b" can\'t be looked up by key (key must not contain "." or ".." path segments); use coolhand get-experiment <id>'
    );
  });

  test.each([
    ['key must not contain "//"', 'a//b'],
    ['key must not start or end with "/"', 'exp/'],
  ])('a valid key with an empty path part (%s) also points at get-experiment <id>', (reason, key) => {
    const err = mapExperimentByKeyError(new Error(`getExperimentByKey: ${reason} (got: "${key}")`), key);
    expect(err.code).toBe('EXPERIMENT_ERROR');
    expect(err.message).toBe(`Key "${key}" can't be looked up by key (${reason}); use coolhand get-experiment <id>`);
  });

  test.each([
    ['key must not be blank', ' '],
    ['key must be at most 255 characters', 'k'.repeat(256)],
    ['key must not have leading or trailing whitespace', ' exp'],
    ['key must not contain control or invisible characters', 'a\nb'],
  ])('a key the server could not hold (%s) is INVALID_ARGS, with no get-experiment advice', (reason, key) => {
    const err = mapExperimentByKeyError(new Error(`getExperimentByKey: ${reason} (got: "${key}")`), key);
    expect(err.code).toBe('INVALID_ARGS');
    expect(err.message).toBe(`${JSON.stringify(key)} is not a valid experiment key (${reason})`);
    expect(err.message).not.toContain('get-experiment');
  });

  test('a 404 names the key and hints at a public key in the private slot', () => {
    expect(mapExperimentByKeyError(new HttpError('Not Found', 404), 'nope').message).toBe(
      'No experiment with key "nope" for this client (or the stored key isn\'t a private key).'
    );
  });

  test('a network failure keeps the generic message', () => {
    expect(mapExperimentByKeyError(new TypeError('fetch failed'), 'k').message).toBe(
      'Experiment request failed: fetch failed'
    );
  });
});
