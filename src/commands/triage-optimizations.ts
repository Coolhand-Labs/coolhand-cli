import { ExitCode } from '../errors.js';
import { logger } from '../logger.js';
import { mcpCall } from './mcp-call.js';
import { isInternalMcpError, repoFlagHint, resolveRepo } from './optimization-repo.js';
import {
  STALE_ASSIGNMENT_GUIDANCE,
  assignmentOf,
  describeAssignment,
  isStale,
  reportError,
} from './optimization-handoff.js';
import type { TriageOptimizationsOptions } from '../types.js';
import { printable } from '../printable.js';

const UNMAPPED_MARKER = '(not yet matched to a repo)';
const UNMAPPED_HINT =
  'Some of these are not yet matched to a repo. Claiming, completing or dismissing one from this repo with --repo-auto (or --repo) teaches Coolhand which repo it belongs to.';

const UNMAPPED_UNSUPPORTED =
  'This Coolhand server cannot list optimizations that are not yet matched to a repo, so only matched ones are shown';

// A server that does not know include_unmapped rejects it with a generic "Internal error", so a read-only
// triage retries once without it and simply lists the mapped items.
async function callTriage(
  args: Record<string, unknown>,
  clientId: string | undefined
): Promise<{ result: unknown; unmappedUnsupported: boolean }> {
  try {
    return { result: await mcpCall('triage_optimizations', args, { clientId }), unmappedUnsupported: false };
  } catch (err) {
    if (args.include_unmapped === undefined || !isInternalMcpError(err)) {
      throw err;
    }
    const withoutUnmapped = { ...args };
    delete withoutUnmapped.include_unmapped;
    return { result: await mcpCall('triage_optimizations', withoutUnmapped, { clientId }), unmappedUnsupported: true };
  }
}

function itemLines(item: Record<string, unknown>): string[] {
  const parts = [item.id, item.title].filter((v): v is string => typeof v === 'string').map(printable);
  const rating = [item.impact, item.complexity].filter((v): v is string => typeof v === 'string').map(printable).join(', ');
  const lines = [`${parts.join('  ')}${rating ? `  (${rating})` : ''}`];
  const assignment = assignmentOf(item);
  if (assignment) {
    lines.push(`    ${describeAssignment(assignment)}`);
  }
  if (item.repo_match === 'unmapped') {
    lines[0] += `  ${UNMAPPED_MARKER}`;
  }
  return lines;
}

export async function run(opts: TriageOptimizationsOptions): Promise<number> {
  try {
    const args: Record<string, unknown> = {};
    if (opts.limit !== undefined) {
      args.limit = opts.limit;
    }
    const repo = await resolveRepo(opts);
    if (repo !== undefined) {
      args.repo = repo;
      args.include_unmapped = true;
    }

    const { result, unmappedUnsupported } = await callTriage(args, opts.clientId);
    const items = Array.isArray((result as { optimizations?: unknown })?.optimizations)
      ? ((result as { optimizations: Array<Record<string, unknown>> }).optimizations)
      : [];
    const staleIds = items.filter((item) => isStale(item) && typeof item.id === 'string').map((item) => item.id as string);
    const unmappedIds = items.filter((item) => item.repo_match === 'unmapped' && typeof item.id === 'string').map((item) => item.id as string);

    if (opts.json) {
      logger.json({ ok: true, result, stale_ids: staleIds, unmapped_ids: unmappedIds, ...(unmappedUnsupported && { unmapped_supported: false }), guidance: STALE_ASSIGNMENT_GUIDANCE });
      return ExitCode.OK;
    }

    if (staleIds.length > 0) {
      logger.info(`${staleIds.length} stale ${staleIds.length === 1 ? 'assignment' : 'assignments'}. ${STALE_ASSIGNMENT_GUIDANCE}\n`);
    }
    if (unmappedUnsupported) {
      const left = (result as { unmapped_count?: unknown } | null)?.unmapped_count;
      logger.info(`${UNMAPPED_UNSUPPORTED}${typeof left === 'number' && left > 0 ? ` (${left} not yet matched were left out)` : ''}.\n`);
    }
    if (unmappedIds.length > 0) {
      logger.info(`${UNMAPPED_HINT}\n`);
    }
    if (items.length === 0) {
      logger.info('No optimizations to triage.');
    }
    for (const item of items) {
      for (const line of itemLines(item)) {
        logger.info(line);
      }
    }
    const r = result as Record<string, unknown>;
    if (typeof r.total_count === 'number' && typeof r.returned === 'number') {
      logger.info(`\nShowing ${r.returned} of ${r.total_count}.`);
    }
    if (items.length > 0) {
      logger.info(
        `Next: coolhand get-optimization <id>  (full brief), then coolhand claim-optimization <id>${repoFlagHint(opts, repo)} before you start.`
      );
    }
    return ExitCode.OK;
  } catch (err) {
    return reportError(err, opts.json);
  }
}
