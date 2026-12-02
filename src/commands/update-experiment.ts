import type { ExperimentDetail } from 'coolhand-node';
import { CliError, ExitCode } from '../errors.js';
import { logger, redact } from '../logger.js';
import { getTemplateClient } from '../api/template-client.js';
import { experimentIdNotFound, mapExperimentHttpError } from '../api/experiment-client.js';
import { experimentLines } from '../format-experiment.js';
import type { UpdateExperimentOptions } from '../types.js';

export async function run(opts: UpdateExperimentOptions): Promise<number> {
  try {
    const coolhand = await getTemplateClient({ clientId: opts.clientId });

    let result: ExperimentDetail | null;
    try {
      result = await coolhand.updateExperiment(opts.id, opts.changes);
    } catch (err) {
      throw mapExperimentHttpError(err, experimentIdNotFound(opts.id));
    }
    if (result === null) {
      // updateExperiment only resolves to null in the SDK's dryRun mode, which the CLI never enables.
      throw new CliError('EXPERIMENT_ERROR', `Experiment "${opts.id}" was not updated: no response received.`);
    }

    if (opts.json) {
      logger.json({ ok: true, result });
    } else {
      logger.info(`Updated experiment "${result.key}".\n`);
      logger.info(experimentLines(result).join('\n'));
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
