import { ExitCode } from '../errors.js';
import { logger } from '../logger.js';
import { mcpCallWithRepo, repoFlagHint, resolveRepo } from './optimization-repo.js';
import { assignmentOf, describeAssignment, optimizationOf, reportError } from './optimization-handoff.js';
import type { ClaimOptimizationOptions } from '../types.js';

export async function run(opts: ClaimOptimizationOptions): Promise<number> {
  try {
    const args: Record<string, unknown> = { id: opts.id };
    if (opts.workItemUrl !== undefined) {
      args.work_item_url = opts.workItemUrl;
    }

    const repo = await resolveRepo(opts);
    if (repo !== undefined) {
      args.repo = repo;
    }

    const result = await mcpCallWithRepo('claim_optimization', args, opts.clientId);

    if (opts.json) {
      logger.json({ ok: true, result, ...(repo !== undefined && { repo }) });
      return ExitCode.OK;
    }
    const assignment = assignmentOf(optimizationOf(result));
    logger.info(assignment ? `Claimed ${opts.id}: ${describeAssignment(assignment)}.` : `Claimed ${opts.id}.`);
    if (repo !== undefined) {
      logger.info(`Repo sent: ${repo}`);
    }
    logger.info(
      `Claiming again refreshes the timestamp. When the change ships: coolhand complete-optimization ${opts.id}${repoFlagHint(opts, repo)} --note "<what changed>" [--pr-url URL]. To turn it down: coolhand close-optimization ${opts.id}${repoFlagHint(opts, repo)} --reason-code <code>.`
    );
    return ExitCode.OK;
  } catch (err) {
    return reportError(err, opts.json);
  }
}
