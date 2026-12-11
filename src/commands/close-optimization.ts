import { ExitCode } from '../errors.js';
import { logger } from '../logger.js';
import { mcpCallWithRepo, resolveRepo } from './optimization-repo.js';
import { optimizationOf, reportError } from './optimization-handoff.js';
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

    // Set when a repo-scoped not_relevant only recorded the rejection: the optimization is still proposed.
    const rejected = optimizationOf(result)?.rejected_for_repo;
    const rejectedForRepo = typeof rejected === 'string' && rejected !== '' ? rejected : undefined;

    if (opts.json) {
      logger.json({
        ok: true,
        result,
        ...(repo !== undefined && { repo }),
        ...(rejectedForRepo !== undefined && { rejected_for_repo: rejectedForRepo }),
      });
    } else if (rejectedForRepo !== undefined) {
      logger.info(`Rejected for ${rejectedForRepo}; still proposed for your other repositories.`);
      logger.info(
        `To close ${opts.id} for the whole client, run: coolhand close-optimization ${opts.id} --reason-code <code> (without --repo/--repo-auto).`
      );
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
