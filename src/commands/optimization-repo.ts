import { execFile } from 'child_process';
import { CliError } from '../errors.js';
import { findOnPath } from '../hooks/identity.js';

const GIT_TIMEOUT_MS = 5000;

export const REPO_FLAG_HELP =
  'Lets Coolhand learn which repo this optimization belongs to, so your next triage lists the right ones';

export const REPO_AUTO_FLAG_HELP =
  "Use the current directory's 'git remote get-url origin' as --repo (cannot be combined with --repo)";

export interface RepoOptions {
  repo?: string;
  repoAuto?: boolean;
}

/** The `origin` remote of the repository in the current directory, for `--repo-auto` and `inbox`. */
export async function gitOriginUrl(): Promise<string> {
  const failure = () => new CliError('INVALID_ARGS', "--repo-auto could not read 'git remote get-url origin' here. Pass --repo <remote> instead.");
  // Resolved from PATH here, not by bare name: on Windows a bare name is looked up in the current
  // directory first, and this runs inside a repository that may not be trusted (the inbox hook).
  const git = await findOnPath('git');
  if (!git) {
    throw failure();
  }
  return new Promise((resolve, reject) => {
    execFile(git, ['remote', 'get-url', 'origin'], { timeout: GIT_TIMEOUT_MS, windowsHide: true }, (err, stdout) => {
      const url = err ? '' : String(stdout).trim();
      if (url) {
        resolve(url);
      } else {
        reject(failure());
      }
    });
  });
}

/** Drops `user:token@` and any `?query` or `#fragment` from a remote so a credential embedded in `origin` never leaves the machine. */
export function stripRemoteCredentials(remote: string): string {
  return remote.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/]*@/i, '$1').replace(/[?#].*$/, '');
}

/** The remote to send for `--repo` / `--repo-auto`, credentials stripped; undefined when neither flag was given. */
export async function resolveRepo(opts: RepoOptions): Promise<string | undefined> {
  const repo = opts.repoAuto ? await gitOriginUrl() : opts.repo;
  return repo === undefined ? undefined : stripRemoteCredentials(repo);
}

/** The flag to repeat in a suggested follow-up command so it sends the same repo; empty when none was used. */
export function repoFlagHint(opts: RepoOptions, repo: string | undefined): string {
  if (repo === undefined) {
    return '';
  }
  return opts.repoAuto ? ' --repo-auto' : ` --repo '${repo.replace(/'/g, "'\\''")}'`;
}

/** True for the generic JSON-RPC failure a server that does not know an argument returns (it reports `Internal error` only). */
export function isInternalMcpError(err: unknown): boolean {
  return err instanceof CliError && err.code === 'MCP_ERROR' && /^MCP error: Internal error$/.test(err.message);
}

/** Calls an optimization tool that was given a `repo`, hinting at an older server when the call fails generically. */
export async function mcpCallWithRepo(
  tool: string,
  args: Record<string, unknown>,
  clientId: string | undefined
): Promise<unknown> {
  // Loaded here, not at the top, because `inbox` imports this file and must not pull in coolhand-node (see src/bin.ts).
  const { mcpCall } = await import('./mcp-call.js');
  try {
    return await mcpCall(tool, args, { clientId });
  } catch (err) {
    if (args.repo !== undefined && isInternalMcpError(err)) {
      throw new CliError(
        'MCP_ERROR',
        `${(err as CliError).message} (If this Coolhand server predates repository mapping, run again without --repo/--repo-auto.)`
      );
    }
    throw err;
  }
}
