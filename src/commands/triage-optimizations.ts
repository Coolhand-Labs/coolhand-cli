import { execFile } from 'child_process';
import { CliError, ExitCode } from '../errors.js';
import { logger } from '../logger.js';
import { mcpCall } from './mcp-call.js';
import {
  STALE_ASSIGNMENT_GUIDANCE,
  assignmentOf,
  describeAssignment,
  isStale,
  reportError,
} from './optimization-handoff.js';
import type { TriageOptimizationsOptions } from '../types.js';

const GIT_TIMEOUT_MS = 5000;

function gitOriginUrl(): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', ['remote', 'get-url', 'origin'], { timeout: GIT_TIMEOUT_MS, windowsHide: true }, (err, stdout) => {
      const url = err ? '' : String(stdout).trim();
      if (url) {
        resolve(url);
      } else {
        reject(new CliError('INVALID_ARGS', "--repo-auto could not read 'git remote get-url origin' here. Pass --repo <remote> instead."));
      }
    });
  });
}

/** Drops `user:token@` from a scheme-style remote so a credential embedded in `origin` never leaves the machine. */
export function stripRemoteCredentials(remote: string): string {
  return remote.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/]*@/i, '$1');
}

function itemLines(item: Record<string, unknown>): string[] {
  const parts = [item.id, item.title].filter((v) => typeof v === 'string');
  const rating = [item.impact, item.complexity].filter((v) => typeof v === 'string').join(', ');
  const lines = [`${parts.join('  ')}${rating ? `  (${rating})` : ''}`];
  const assignment = assignmentOf(item);
  if (assignment) {
    lines.push(`    ${describeAssignment(assignment)}`);
  }
  return lines;
}

export async function run(opts: TriageOptimizationsOptions): Promise<number> {
  try {
    const args: Record<string, unknown> = {};
    if (opts.limit !== undefined) {
      args.limit = opts.limit;
    }
    const repo = opts.repoAuto ? await gitOriginUrl() : opts.repo;
    if (repo !== undefined) {
      args.repo = stripRemoteCredentials(repo);
    }

    const result = await mcpCall('triage_optimizations', args, { clientId: opts.clientId });
    const items = Array.isArray((result as { optimizations?: unknown })?.optimizations)
      ? ((result as { optimizations: Array<Record<string, unknown>> }).optimizations)
      : [];
    const staleIds = items.filter((item) => isStale(item) && typeof item.id === 'string').map((item) => item.id as string);

    if (opts.json) {
      logger.json({ ok: true, result, stale_ids: staleIds, guidance: STALE_ASSIGNMENT_GUIDANCE });
      return ExitCode.OK;
    }

    if (staleIds.length > 0) {
      logger.info(`${staleIds.length} stale ${staleIds.length === 1 ? 'assignment' : 'assignments'}. ${STALE_ASSIGNMENT_GUIDANCE}\n`);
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
        'Next: coolhand get-optimization <id>  (full brief), then coolhand claim-optimization <id> before you start.'
      );
    }
    return ExitCode.OK;
  } catch (err) {
    return reportError(err, opts.json);
  }
}
