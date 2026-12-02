import type { ExperimentDetail } from 'coolhand-node';
import { CliError, ExitCode } from '../errors.js';
import { logger, redact } from '../logger.js';
import { getTemplateClient } from '../api/template-client.js';
import { mapExperimentHttpError } from '../api/experiment-client.js';
import { experimentLines } from '../format-experiment.js';
import type { RegisterExperimentOptions } from '../types.js';

export async function run(opts: RegisterExperimentOptions): Promise<number> {
  try {
    const coolhand = await getTemplateClient({ clientId: opts.clientId });

    let result: ExperimentDetail | null;
    try {
      result = await coolhand.registerExperiment(opts.experiment);
    } catch (err) {
      throw mapExperimentHttpError(err);
    }
    if (result === null) {
      // registerExperiment only resolves to null in the SDK's dryRun mode, which the CLI never enables.
      throw new CliError('EXPERIMENT_ERROR', `Experiment "${opts.experiment.key}" was not registered: no response received.`);
    }

    if (opts.json) {
      logger.json({ ok: true, result });
    } else {
      logger.info(`Registered experiment "${result.key}".\n`);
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
