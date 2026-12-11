import type { ListExperimentsParams, ListExperimentsResponse } from 'coolhand-node';
import { CliError, ExitCode } from '../errors.js';
import { logger, redact } from '../logger.js';
import { getTemplateClient } from '../api/template-client.js';
import { mapExperimentHttpError } from '../api/experiment-client.js';
import { experimentRow, redactionNote } from '../format-experiment.js';
import type { ListExperimentsOptions } from '../types.js';

export async function run(opts: ListExperimentsOptions): Promise<number> {
  try {
    const coolhand = await getTemplateClient({ clientId: opts.clientId });

    const params: ListExperimentsParams = {};
    if (opts.status !== undefined) {
      params.status = opts.status;
    }
    if (opts.origin !== undefined) {
      params.origin = opts.origin;
    }
    if (opts.kind !== undefined) {
      params.kind = opts.kind;
    }
    if (opts.workloadId !== undefined) {
      params.workloadId = opts.workloadId;
    }
    if (opts.search !== undefined) {
      params.q = opts.search;
    }
    if (opts.page !== undefined) {
      params.page = opts.page;
    }
    if (opts.perPage !== undefined) {
      params.per = opts.perPage;
    }

    let result: ListExperimentsResponse;
    try {
      result = await coolhand.listExperiments(params);
    } catch (err) {
      throw mapExperimentHttpError(err);
    }

    if (opts.json) {
      logger.json({ ok: true, result });
    } else {
      const { pagination } = result;
      logger.info(
        `Page ${pagination.current_page} of ${pagination.total_pages} (${pagination.total_count} total) — use --page N to navigate`
      );
      const rows = result.experiments.map(experimentRow);
      for (const row of rows) {
        logger.info(row);
      }
      const note = redactionNote(rows.join('\n'));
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
