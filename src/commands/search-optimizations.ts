import { CliError, ExitCode } from '../errors.js';
import { logger, redact } from '../logger.js';
import { mcpCall } from './mcp-call.js';
import type { SearchOptimizationsOptions } from '../types.js';

// The server replies { optimizations, pagination: { current_page, per_page, total_count, total_pages, ... } }.
function paginationHint(result: unknown): string | undefined {
  const pagination = (result as { pagination?: unknown } | null | undefined)?.pagination;
  if (!pagination || typeof pagination !== 'object') {
    return undefined;
  }
  const p = pagination as Record<string, unknown>;
  if (typeof p.current_page !== 'number' || typeof p.total_count !== 'number') {
    return undefined;
  }
  const perPage = typeof p.per_page === 'number' && p.per_page > 0 ? p.per_page : 20;
  const totalPages = typeof p.total_pages === 'number' ? p.total_pages : Math.ceil(p.total_count / perPage);
  return `Page ${p.current_page} of ${totalPages} (${p.total_count} total) — use --page N to navigate`;
}

export async function run(opts: SearchOptimizationsOptions): Promise<number> {
  try {
    const args: Record<string, unknown> = {};
    if (opts.status !== undefined) {
      args.status = opts.status;
    }
    if (opts.type !== undefined) {
      args.optimization_type = opts.type;
    }
    if (opts.category !== undefined) {
      args.category = opts.category;
    }
    if (opts.query !== undefined) {
      args.query = opts.query;
    }
    if (opts.page !== undefined) {
      args.page = opts.page;
    }
    if (opts.perPage !== undefined) {
      args.per_page = opts.perPage;
    }
    if (opts.templateId !== undefined) {
      args.template_id = opts.templateId;
    }
    if (opts.workloadId !== undefined) {
      args.workload_id = opts.workloadId;
    }
    if (opts.daysBack !== undefined) {
      args.days_back = opts.daysBack;
    }
    if (opts.sortBy !== undefined) {
      args.sort_by = opts.sortBy;
    }

    const result = await mcpCall('search_optimizations', args, { clientId: opts.clientId });

    if (opts.json) {
      logger.json({ ok: true, result });
    } else {
      const hint = paginationHint(result);
      if (hint) {
        logger.info(hint);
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
