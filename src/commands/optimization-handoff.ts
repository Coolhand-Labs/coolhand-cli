import { execFile } from 'child_process';
import { CliError } from '../errors.js';
import { logger, redact } from '../logger.js';

export const STALE_ASSIGNMENT_GUIDANCE =
  'Review stale assignments first: an assignment is only a hint that someone said they would work on it. ' +
  'Check whether the work is real (an open pull request or work item at work_item_url), then take the ' +
  'optimization over with claim-optimization, finish it with complete-optimization, or dismiss it with ' +
  'close-optimization --reason-code.';

export const STALE_ASSIGNMENT_HELP =
  'Stale assignments (unresolved for 7+ days) are shown as STALE. Review them first: check the work item or pull request, then take over with claim-optimization, finish with complete-optimization, or dismiss with close-optimization --reason-code.';

export const REASON_CODES = [
  'not_relevant',
  'already_done',
  'wrong_analysis',
  'insufficient_context',
  'too_risky',
  'not_now',
  'other',
] as const;

interface Assignment {
  assigned_to?: { name?: unknown; type?: unknown };
  days_ago?: unknown;
  stale?: unknown;
  work_item_url?: unknown;
}

export function assignmentOf(optimization: unknown): Assignment | undefined {
  if (typeof optimization !== 'object' || optimization === null) {
    return undefined;
  }
  const a = (optimization as Record<string, unknown>).assignment;
  return typeof a === 'object' && a !== null ? (a as Assignment) : undefined;
}

export function isStale(optimization: unknown): boolean {
  return assignmentOf(optimization)?.stale === true;
}

export function describeAssignment(assignment: Assignment): string {
  const who = typeof assignment.assigned_to?.name === 'string' ? assignment.assigned_to.name : 'someone';
  const days = typeof assignment.days_ago === 'number' ? assignment.days_ago : undefined;
  let when = '';
  if (days === 0) {
    when = ' today';
  } else if (days !== undefined) {
    when = ` ${days} ${days === 1 ? 'day' : 'days'} ago`;
  }
  const stale = assignment.stale === true ? ' [STALE]' : '';
  const url = typeof assignment.work_item_url === 'string' ? ` (work item: ${assignment.work_item_url})` : '';
  return `assigned to ${who}${when}${stale}${url}`;
}

/** The optimization inside a tool result, which wraps it as `{ optimization: {...} }`. */
export function optimizationOf(result: unknown): Record<string, unknown> | undefined {
  if (typeof result !== 'object' || result === null) {
    return undefined;
  }
  const inner = (result as Record<string, unknown>).optimization;
  return typeof inner === 'object' && inner !== null ? (inner as Record<string, unknown>) : undefined;
}

/** Prints a failure the way every optimization command does, or rethrows anything that is not a CliError. */
export function reportError(err: unknown, json: boolean | undefined): number {
  if (err instanceof CliError) {
    if (json) {
      logger.json({ ok: false, error: err.code, message: redact(err.message) });
    } else {
      logger.info(`Error: ${redact(err.message)} [${err.code}]`);
    }
    return err.exitCode;
  }
  throw err;
}

const GIT_TIMEOUT_MS = 5000;

/** The `origin` remote of the repository in the current directory, for `--repo-auto`. */
export function gitOriginUrl(): Promise<string> {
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
