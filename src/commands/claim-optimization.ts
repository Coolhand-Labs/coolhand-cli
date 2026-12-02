import { ExitCode } from '../errors.js';
import { logger } from '../logger.js';
import { mcpCall } from './mcp-call.js';
import { assignmentOf, describeAssignment, optimizationOf, reportError } from './optimization-handoff.js';
import type { ClaimOptimizationOptions } from '../types.js';

export async function run(opts: ClaimOptimizationOptions): Promise<number> {
  try {
    const args: Record<string, unknown> = { id: opts.id };
    if (opts.workItemUrl !== undefined) {
      args.work_item_url = opts.workItemUrl;
    }

    const result = await mcpCall('claim_optimization', args, { clientId: opts.clientId });

    if (opts.json) {
      logger.json({ ok: true, result });
      return ExitCode.OK;
    }
    const assignment = assignmentOf(optimizationOf(result));
    logger.info(assignment ? `Claimed ${opts.id}: ${describeAssignment(assignment)}.` : `Claimed ${opts.id}.`);
    logger.info(
      `Claiming again refreshes the timestamp. When the change ships: coolhand complete-optimization ${opts.id} --note "<what changed>" [--pr-url URL]. To turn it down: coolhand close-optimization ${opts.id} --reason-code <code>.`
    );
    return ExitCode.OK;
  } catch (err) {
    return reportError(err, opts.json);
  }
}
