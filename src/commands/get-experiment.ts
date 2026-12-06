import type { Coolhand, ExperimentDetail } from 'coolhand-node';
import { CliError, ExitCode } from '../errors.js';
import { logger, redact } from '../logger.js';
import { getTemplateClient } from '../api/template-client.js';
import { experimentIdNotFound, mapExperimentByKeyError, mapExperimentHttpError } from '../api/experiment-client.js';
import { experimentLines, redactionNote } from '../format-experiment.js';
import type { GetExperimentByKeyOptions, GetExperimentOptions } from '../types.js';

interface ShowOptions {
  json?: boolean;
  clientId?: string;
}

export interface ExperimentRequest {
  load: (coolhand: Coolhand) => Promise<ExperimentDetail | null>;
  mapError: (err: unknown) => CliError;
  /**
   * Reported when `load` resolves to `null`. Only the write methods can, and only in the SDK's
   * `dryRun` mode, which the CLI never enables.
   */
  nullResultMessage?: string;
  /** Printed before the experiment in text mode. */
  heading?: (result: ExperimentDetail) => string;
}

/**
 * Runs one experiment request and prints the experiment it returns, or the `CliError` envelope.
 * Shared by `get-experiment`, `get-experiment-by-key`, `register-experiment` and `update-experiment`.
 */
export async function showExperiment(opts: ShowOptions, request: ExperimentRequest): Promise<number> {
  try {
    const coolhand = await getTemplateClient({ clientId: opts.clientId });

    let result: ExperimentDetail | null;
    try {
      result = await request.load(coolhand);
    } catch (err) {
      throw request.mapError(err);
    }
    if (result === null) {
      throw new CliError('EXPERIMENT_ERROR', request.nullResultMessage ?? 'No experiment was returned.');
    }
    // A public key in the private-key slot gets a 200 by-key response with only the status fields.
    if (!Array.isArray(result.arms)) {
      throw new CliError(
        'EXPERIMENT_ERROR',
        "The server returned the status-only view of this experiment, which means the stored key is not a private key. Run 'coolhand login --scope private' to store one."
      );
    }

    if (opts.json) {
      logger.json({ ok: true, result });
    } else {
      const heading = request.heading?.(result);
      if (heading !== undefined) {
        logger.info(`${heading}\n`);
      }
      const text = experimentLines(result).join('\n');
      logger.info(text);
      const note = redactionNote(`${heading ?? ''}\n${text}`);
      if (note !== undefined) {
        logger.info(note);
      }
    }
    return ExitCode.OK;
  } catch (err) {
    if (err instanceof CliError) {
      if (opts.json) {
        logger.json({ ok: false, error: err.code, message: redact(err.message) });
      } else {
        logger.info(`Error: ${redact(err.message)} [${err.code}]`);
      }
      return err.exitCode;
    }
    throw err;
  }
}

/** `get-experiment <id>`: by the hashid `list-experiments` returns. */
export function run(opts: GetExperimentOptions): Promise<number> {
  return showExperiment(opts, {
    load: (coolhand) => coolhand.getExperiment(opts.id),
    mapError: (err) => mapExperimentHttpError(err, experimentIdNotFound(opts.id)),
  });
}

/** `get-experiment-by-key <key>`: by the key the experiment was registered with. */
export function runByKey(opts: GetExperimentByKeyOptions): Promise<number> {
  return showExperiment(opts, {
    load: (coolhand) => coolhand.getExperimentByKey(opts.key),
    mapError: (err) => mapExperimentByKeyError(err, opts.key),
  });
}
