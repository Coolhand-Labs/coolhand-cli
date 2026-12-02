import { ExitCode } from '../errors.js';
import { logger } from '../logger.js';
import { mcpCall } from './mcp-call.js';
import { reportError } from './optimization-handoff.js';
import type { CloseOptimizationOptions } from '../types.js';

export async function run(opts: CloseOptimizationOptions): Promise<number> {
  try {
    const args: Record<string, unknown> = { id: opts.id, reason_code: opts.reasonCode };
    if (opts.reason !== undefined) {
      args.explanation = opts.reason;
    }

    const result = await mcpCall('close_optimization', args, { clientId: opts.clientId });

    if (opts.json) {
      logger.json({ ok: true, result });
    } else {
      logger.info(JSON.stringify(result, null, 2));
    }
    return ExitCode.OK;
  } catch (err) {
    return reportError(err, opts.json);
  }
}
