import type { Coolhand, ExperimentDetail } from 'coolhand-node';
import { CliError, ExitCode } from '../errors.js';
import { logger, redact } from '../logger.js';
import { getTemplateClient } from '../api/template-client.js';
import { experimentIdNotFound, mapExperimentHttpError } from '../api/experiment-client.js';
import { experimentLines } from '../format-experiment.js';
import type { GetExperimentByKeyOptions, GetExperimentOptions } from '../types.js';

interface ShowOptions {
  json?: boolean;
  clientId?: string;
}

async function show(
  opts: ShowOptions,
  fetch: (coolhand: Coolhand) => Promise<ExperimentDetail>,
  notFoundMessage: string
): Promise<number> {
  try {
    const coolhand = await getTemplateClient({ clientId: opts.clientId });

    let result: ExperimentDetail;
    try {
      result = await fetch(coolhand);
    } catch (err) {
      throw mapExperimentHttpError(err, notFoundMessage);
    }

    if (opts.json) {
      logger.json({ ok: true, result });
    } else {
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

/** `get-experiment <id>`: by the hashid `list-experiments` returns. */
export function run(opts: GetExperimentOptions): Promise<number> {
  return show(
    opts,
    (coolhand) => coolhand.getExperiment(opts.id),
    experimentIdNotFound(opts.id)
  );
}

/** `get-experiment-by-key <key>`: by the key the experiment was registered with. */
export function runByKey(opts: GetExperimentByKeyOptions): Promise<number> {
  return show(
    opts,
    (coolhand) => coolhand.getExperimentByKey(opts.key),
    `No experiment with key "${opts.key}" for this client.`
  );
}
