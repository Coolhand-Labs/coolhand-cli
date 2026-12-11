import type { SearchWorkloadsParams, SearchWorkloadsResponse } from 'coolhand-node';
import { CliError, ExitCode } from '../errors.js';
import { logger, redact } from '../logger.js';
import { getWorkloadClient, mapWorkloadHttpError } from '../api/workload-client.js';
import { metricsLines } from '../format-cost.js';
import type { SearchWorkloadsOptions } from '../types.js';
import { printable } from '../printable.js';
import { paginationLine } from '../format-pagination.js';

export async function run(opts: SearchWorkloadsOptions): Promise<number> {
  try {
    const coolhand = await getWorkloadClient({ clientId: opts.clientId });

    const params: SearchWorkloadsParams = {};
    if (opts.search !== undefined) {
      params.search = opts.search;
    }
    if (opts.includeArchived) {
      params.includeArchived = true;
    }
    if (opts.includeSystem) {
      params.includeSystem = true;
    }
    if (opts.includeTemplates) {
      params.includeTemplates = true;
    }
    if (opts.includeMetrics) {
      params.includeMetrics = true;
    }
    if (opts.daysBack !== undefined) {
      params.daysBack = opts.daysBack;
    }
    if (opts.since !== undefined) {
      params.since = opts.since;
    }
    if (opts.until !== undefined) {
      params.until = opts.until;
    }
    if (opts.page !== undefined) {
      params.page = opts.page;
    }
    if (opts.perPage !== undefined) {
      params.per = opts.perPage;
    }

    let result: SearchWorkloadsResponse;
    try {
      result = await coolhand.searchWorkloads(params);
    } catch (err) {
      throw mapWorkloadHttpError(err);
    }

    if (opts.json) {
      logger.json({ ok: true, result });
    } else {
      const { pagination } = result;
      logger.info(paginationLine(pagination));
      for (const w of result.workloads) {
        logger.info(
          `${printable(String(w.id))}  ${printable(String(w.name))}  (${w.template_count} templates, ${w.log_count} logs)`
        );
        for (const t of w.templates ?? []) {
          logger.info(`    template ${printable(String(t.id))}  ${printable(String(t.name))}${t.status ? ` (${printable(String(t.status))})` : ''}`);
        }
        if (w.metrics) {
          for (const line of metricsLines(w.metrics)) {
            logger.info(`    ${line}`);
          }
        }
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
