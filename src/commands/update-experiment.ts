import { experimentIdNotFound, mapExperimentHttpError } from '../api/experiment-client.js';
import { showExperiment } from './get-experiment.js';
import type { UpdateExperimentOptions } from '../types.js';

export function run(opts: UpdateExperimentOptions): Promise<number> {
  return showExperiment(opts, {
    load: (coolhand) => coolhand.updateExperiment(opts.id, opts.changes),
    mapError: (err) => mapExperimentHttpError(err, experimentIdNotFound(opts.id)),
    nullResultMessage: `Experiment "${opts.id}" was not updated: no response received.`,
    heading: (result) => `Updated experiment "${result.key}".`,
  });
}
