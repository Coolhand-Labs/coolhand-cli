import type { WorkloadSummary } from 'coolhand-node';
import { CliError, ExitCode } from '../errors.js';
import { logger, redact } from '../logger.js';
import { getWorkloadClient, mapWorkloadHttpError } from '../api/workload-client.js';
import type { GetWorkloadOptions } from '../types.js';

export async function run(opts: GetWorkloadOptions): Promise<number> {
  try {
    const coolhand = await getWorkloadClient({ clientId: opts.clientId });

    let result: WorkloadSummary;
    try {
      result = await coolhand.getWorkload(opts.id);
    } catch (err) {
      throw mapWorkloadHttpError(err);
    }

    if (opts.json) {
      logger.json({ ok: true, result });
    } else {
      logger.info(JSON.stringify(result, null, 2));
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
