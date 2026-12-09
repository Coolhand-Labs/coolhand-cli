import type { ApprenticeComparisonParams, ApprenticeComparisonResponse } from 'coolhand-node';
import { CliError, ExitCode } from '../errors.js';
import { logger, redact } from '../logger.js';
import { getTemplateClient } from '../api/template-client.js';
import { mapApprenticeComparisonHttpError } from '../api/apprentice-comparison-client.js';
import { apprenticeComparisonLines } from '../format-apprentice-comparison.js';
import type { GetApprenticeComparisonOptions } from '../types.js';

export async function run(opts: GetApprenticeComparisonOptions): Promise<number> {
  try {
    const coolhand = await getTemplateClient({ clientId: opts.clientId });

    const params: ApprenticeComparisonParams = {};
    if (opts.workloadId !== undefined) {
      params.workloadId = opts.workloadId;
    }
    if (opts.since !== undefined) {
      params.since = opts.since;
    }
    if (opts.until !== undefined) {
      params.until = opts.until;
    }
    if (opts.category !== undefined) {
      params.category = opts.category;
    }
    if (opts.answerKey !== undefined) {
      params.answerKey = opts.answerKey;
    }
    if (opts.page !== undefined) {
      params.page = opts.page;
    }
    if (opts.per !== undefined) {
      params.per = opts.per;
    }

    let result: ApprenticeComparisonResponse;
    try {
      result = await coolhand.getApprenticeComparison(params);
    } catch (err) {
      throw mapApprenticeComparisonHttpError(err);
    }

    if (opts.json) {
      logger.json({ ok: true, result });
    } else {
      for (const line of apprenticeComparisonLines(result)) {
        logger.info(line);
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
