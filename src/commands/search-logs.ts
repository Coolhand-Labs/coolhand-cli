import type { LlmRequestLogOrder, SearchLogsParams, SearchLogsResponse } from 'coolhand-node';
import { CliError, ExitCode } from '../errors.js';
import { logger, redact } from '../logger.js';
import { getLogClient, mapLogHttpError } from '../api/log-client.js';
import { formatCost } from '../format-cost.js';
import type { SearchLogsOptions } from '../types.js';

export async function run(opts: SearchLogsOptions): Promise<number> {
  try {
    const coolhand = await getLogClient({ clientId: opts.clientId });

    const params: SearchLogsParams = {};
    if (opts.templateId !== undefined) {
      params.templateId = opts.templateId;
    }
    if (opts.workloadId !== undefined) {
      params.workloadId = opts.workloadId;
    }
    if (opts.systemPromptContains !== undefined) {
      params.systemPromptContains = opts.systemPromptContains;
    }
    if (opts.userPromptContains !== undefined) {
      params.userPromptContains = opts.userPromptContains;
    }
    if (opts.model !== undefined) {
      params.model = opts.model;
    }
    if (opts.sourceApi !== undefined) {
      params.sourceApi = opts.sourceApi;
    }
    if (opts.sourceApiResult !== undefined) {
      params.sourceApiResult = opts.sourceApiResult;
    }
    if (opts.unmatchedOnly) {
      params.unmatchedOnly = true;
    }
    if (opts.daysBack !== undefined) {
      params.daysBack = opts.daysBack;
    }
    if (opts.sourceApplication !== undefined) {
      params.sourceApplication = opts.sourceApplication;
    }
    if (opts.projectPath !== undefined) {
      params.projectPath = opts.projectPath;
    }
    if (opts.experimentKey !== undefined) {
      params.experimentKey = opts.experimentKey;
    }
    if (opts.experimentArm !== undefined) {
      params.experimentArm = opts.experimentArm;
    }
    if (opts.since !== undefined) {
      params.since = opts.since;
    }
    if (opts.until !== undefined) {
      params.until = opts.until;
    }
    if (opts.minCost !== undefined) {
      params.minCost = opts.minCost;
    }
    if (opts.order !== undefined) {
      // Not allowlisted client-side: an unknown value is a server 422 that surfaces as a CliError.
      params.order = opts.order as LlmRequestLogOrder;
    }
    if (opts.includePrompts) {
      params.includePrompts = true;
    }
    if (opts.includeTotal) {
      params.includeTotal = true;
    }
    if (opts.sort !== undefined) {
      params.sort = opts.sort;
    }
    if (opts.page !== undefined) {
      params.page = opts.page;
    }
    if (opts.perPage !== undefined) {
      params.per = opts.perPage;
    }

    let result: SearchLogsResponse;
    try {
      result = await coolhand.searchLogs(params);
    } catch (err) {
      throw mapLogHttpError(err, 'Log search failed.');
    }

    if (opts.json) {
      logger.json({ ok: true, result });
    } else {
      const { pagination } = result;
      logger.info(
        `Page ${pagination.current_page} of ${pagination.total_pages} (${pagination.total_count} total) — use --page N to navigate`
      );
      for (const log of result.logs) {
        logger.info(`${log.id}  cost ${formatCost(log.cost)}`);
      }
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
