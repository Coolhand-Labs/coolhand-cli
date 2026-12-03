import { mapExperimentHttpError } from '../api/experiment-client.js';
import { showExperiment } from './get-experiment.js';
import type { RegisterExperimentOptions } from '../types.js';

export function run(opts: RegisterExperimentOptions): Promise<number> {
  return showExperiment(opts, {
    load: (coolhand) => coolhand.registerExperiment(opts.experiment),
    mapError: (err) => mapExperimentHttpError(err),
    nullResultMessage: `Experiment "${opts.experiment.key}" was not registered: no response received.`,
    heading: (result) => `Registered experiment "${result.key}".`,
  });
}
