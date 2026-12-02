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
