import { ExitCode } from '../errors.js';
import { logger } from '../logger.js';
import { mcpCall } from './mcp-call.js';
import { reportError } from './optimization-handoff.js';
import type { CompleteOptimizationOptions } from '../types.js';

export async function run(opts: CompleteOptimizationOptions): Promise<number> {
  try {
    const args: Record<string, unknown> = { id: opts.id, note: opts.note };
    if (opts.prUrl !== undefined) {
      args.pr_url = opts.prUrl;
    }

    const result = await mcpCall('complete_optimization', args, { clientId: opts.clientId });

    if (opts.json) {
      logger.json({ ok: true, result });
    } else {
      logger.info(`Completed ${opts.id}.`);
    }
    return ExitCode.OK;
  } catch (err) {
    return reportError(err, opts.json);
  }
}
