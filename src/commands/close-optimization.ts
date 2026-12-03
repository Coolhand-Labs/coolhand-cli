import { ExitCode } from '../errors.js';
import { logger } from '../logger.js';
import { mcpCallWithRepo, resolveRepo } from './optimization-repo.js';
import { reportError } from './optimization-handoff.js';
import type { CloseOptimizationOptions } from '../types.js';

export async function run(opts: CloseOptimizationOptions): Promise<number> {
  try {
    const args: Record<string, unknown> = { id: opts.id, reason_code: opts.reasonCode };
    if (opts.reason !== undefined) {
      args.explanation = opts.reason;
    }

    const repo = await resolveRepo(opts);
    if (repo !== undefined) {
      args.repo = repo;
    }

    const result = await mcpCallWithRepo('close_optimization', args, opts.clientId);

    if (opts.json) {
      logger.json({ ok: true, result, ...(repo !== undefined && { repo }) });
    } else {
      logger.info(JSON.stringify(result, null, 2));
      if (repo !== undefined) {
        logger.info(`Repo sent: ${repo}`);
      }
    }
    return ExitCode.OK;
  } catch (err) {
    return reportError(err, opts.json);
  }
}
