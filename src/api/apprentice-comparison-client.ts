import { HttpError } from 'coolhand-node';
import { CliError } from '../errors.js';
import { PRIVATE_KEY_REJECTED } from './template-client.js';

/**
 * Maps an error thrown by `Coolhand#getApprenticeComparison` to a `CliError`. The client itself comes
 * from `getTemplateClient`. A `422` keeps its field errors, which coolhand-node puts in `err.message`
 * as `Apprentice comparison request failed (<status>): <body>`.
 */
export function mapApprenticeComparisonHttpError(err: unknown): CliError {
  if (err instanceof HttpError) {
    if (err.status === 401) {
      return new CliError('APPRENTICE_COMPARISON_ERROR', PRIVATE_KEY_REJECTED);
    }
    if (err.status === 504) {
      return new CliError(
        'APPRENTICE_COMPARISON_ERROR',
        'The comparison timed out. Shorten the window with --since/--until or pass --workload-id.'
      );
    }
    return new CliError('APPRENTICE_COMPARISON_ERROR', err.message);
  }
  return new CliError('APPRENTICE_COMPARISON_ERROR', `Apprentice comparison request failed: ${(err as Error).message}`);
}
