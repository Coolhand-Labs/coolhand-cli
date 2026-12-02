import { HttpError } from 'coolhand-node';
import { CliError } from '../errors.js';
import { PRIVATE_KEY_REJECTED } from './template-client.js';

/** The `404` message for a route addressed by experiment hashid. */
export function experimentIdNotFound(id: string): string {
  return `Experiment "${id}" not found (or does not belong to this client).`;
}

/**
 * Maps an error thrown by the `Coolhand` experiment methods to a `CliError`. The client itself comes
 * from `getTemplateClient`: experiments use the same private-key `Coolhand` instance.
 *
 * A `401` or `404` gets its own message. `notFoundMessage` defaults to the one for a collection
 * route, which only 404s on a server without this API. Any other status passes `err.message`
 * through, which coolhand-node formats as `Experiment request failed (<status>): <body>`, so a
 * `422` keeps its field errors.
 */
export function mapExperimentHttpError(
  err: unknown,
  notFoundMessage = 'This server has no experiments endpoint (404).'
): CliError {
  if (err instanceof HttpError) {
    if (err.status === 401) {
      return new CliError('EXPERIMENT_ERROR', PRIVATE_KEY_REJECTED);
    }
    if (err.status === 404) {
      return new CliError('EXPERIMENT_ERROR', notFoundMessage);
    }
    return new CliError('EXPERIMENT_ERROR', err.message);
  }
  return new CliError('EXPERIMENT_ERROR', `Experiment request failed: ${(err as Error).message}`);
}

const BY_KEY_REFUSAL_PREFIX = 'getExperimentByKey: ';

/**
 * The refusals for a key with an empty, `.` or `..` path part (`a//b`, `exp/`, `a/../b`): a valid
 * key that URL parsing would resolve away, so it can only be fetched by id. Every other refusal
 * (blank, too long, stray whitespace or invisible characters) is a key the server can't hold.
 */
const PATH_PART_REFUSAL =
  /^key must not (?:start or end with "\/"|contain "\/\/"|contain "\." or "\.\." path segments)$/;

/**
 * `mapExperimentHttpError` for `getExperimentByKey`, plus the keys coolhand-node refuses before
 * sending, which it throws as a plain `Error` prefixed with the method name. Other non-HTTP errors,
 * such as a network failure, keep the generic message.
 */
export function mapExperimentByKeyError(err: unknown, key: string): CliError {
  if (!(err instanceof HttpError) && err instanceof Error && err.message.startsWith(BY_KEY_REFUSAL_PREFIX)) {
    const reason = err.message.slice(BY_KEY_REFUSAL_PREFIX.length).replace(/\s*\(got: .*\)$/s, '');
    if (PATH_PART_REFUSAL.test(reason)) {
      return new CliError(
        'EXPERIMENT_ERROR',
        `Key "${key}" can't be looked up by key (${reason}); use coolhand get-experiment <id>`
      );
    }
    return new CliError('INVALID_ARGS', `${JSON.stringify(key)} is not a valid experiment key (${reason})`);
  }
  return mapExperimentHttpError(
    err,
    `No experiment with key "${key}" for this client (or the stored key isn't a private key).`
  );
}
