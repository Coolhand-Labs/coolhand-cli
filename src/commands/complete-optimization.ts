import { ExitCode } from '../errors.js';
import { logger } from '../logger.js';
import { mcpCallWithRepo, resolveRepo } from './optimization-repo.js';
import { reportError } from './optimization-handoff.js';
import type { CompleteOptimizationOptions } from '../types.js';

export async function run(opts: CompleteOptimizationOptions): Promise<number> {
  try {
    const args: Record<string, unknown> = { id: opts.id, note: opts.note };
    if (opts.prUrl !== undefined) {
      args.pr_url = opts.prUrl;
    }

    const repo = await resolveRepo(opts);
    if (repo !== undefined) {
      args.repo = repo;
    }

    const result = await mcpCallWithRepo('complete_optimization', args, opts.clientId);

    if (opts.json) {
      logger.json({ ok: true, result, ...(repo !== undefined && { repo }) });
    } else {
      logger.info(`Completed ${opts.id}.${repo !== undefined ? ` Repo sent: ${repo}` : ''}`);
    }
    return ExitCode.OK;
  } catch (err) {
    return reportError(err, opts.json);
  }
}
