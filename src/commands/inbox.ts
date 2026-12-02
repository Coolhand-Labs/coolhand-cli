import { spawn } from 'child_process';
import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { isAllowedBaseUrlScheme } from '../base-url.js';
import { atomicWriteFile, configDir, loadConfig, selectStoredClient } from '../config.js';
import { CliError, ExitCode } from '../errors.js';
import { logHookEvent } from '../hooks/hook-log.js';
import { logger } from '../logger.js';
import { type ConfigFile, DEFAULT_BASE_URL, type InboxHookOutput, type InboxOptions } from '../types.js';
import { gitOriginUrl, stripRemoteCredentials } from './optimization-repo.js';

/** A cached answer older than this is shown anyway and refreshed in the background. */
export const INBOX_REFRESH_AFTER_MS = 15 * 60 * 1000;
/** A cached answer older than this is no longer shown, so a refresh that keeps failing (key revoked, endpoint gone) does not nudge forever. */
export const INBOX_SHOW_FOR_MS = 7 * 24 * 60 * 60 * 1000;
/** The background refresh gives up after this long. */
export const INBOX_REQUEST_TIMEOUT_MS = 5_000;

const HOOK_OUTPUTS: readonly InboxHookOutput[] = ['claude', 'plain', 'json'];

export interface InboxCounts {
  matching: number;
  high_impact: number;
  unmapped: number;
  stale_assigned: number;
}

interface CacheEntry {
  /** When a refresh was last started (or finished): the clock the refresh interval runs on, so an offline machine is not retried on every session start. */
  checked_at: string;
  /** The last answer the server gave and when it gave it; kept when a later refresh fails, until `INBOX_SHOW_FOR_MS`. */
  counts?: InboxCounts;
  fetched_at?: string;
}

export interface InboxDeps {
  now?: () => number;
  fetchFn?: typeof fetch;
  spawnFn?: typeof spawn;
  /** The `origin` remote of the current directory. */
  gitRemote?: () => Promise<string>;
  write?: (text: string) => void;
}

// A host needs a dot (or is localhost), so an SSH config alias is not a remote.
const HOST = '(?:[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)+|localhost)';
const SEGMENT = '[^\\s/:@?#]+';
const PATH = `${SEGMENT}(?:/${SEGMENT})+`;
const REMOTE_FORMS = [
  new RegExp(`^[A-Za-z][A-Za-z0-9+.-]*://(?:[^@/\\s]*@)?(${HOST})(?::\\d+)?/(${PATH})$`),
  new RegExp(`^(?:[^@\\s/]+@)?(${HOST}):(${PATH})$`),
  new RegExp(`^(${HOST})/(${PATH})$`),
];
// An owner with a dot is a mistyped host/owner, not a GitHub owner.
const BARE_FORM = new RegExp(`^([^\\s/:@?#.]+/${SEGMENT})$`);

function parseRepoRemote(remote: string): string | undefined {
  const text = stripRemoteCredentials(remote.trim()).replace(/\/+$/, '');
  if (!text || text.length > 255) {
    return undefined;
  }
  for (const form of REMOTE_FORMS) {
    const match = form.exec(text);
    if (match) {
      return `${match[1].toLowerCase()}/${match[2].replace(/\.git$/, '')}`;
    }
  }
  const bare = BARE_FORM.exec(text);
  return bare ? `github.com/${bare[1].replace(/\.git$/, '')}` : undefined;
}

/**
 * Reduces a git remote to `host/owner/name`, the form the server matches on, so the SSH and HTTPS
 * clones of one repository share a cache entry and nothing but the repository's name leaves the
 * machine (no credentials, port or scheme). Follows the server's `RepoRemoteNormalizer`, including
 * its rule that a key is only valid when normalizing it again gives the same key (the server answers
 * 422 otherwise); `undefined` for anything that is not a recognizable remote.
 */
export function normalizeRepoRemote(remote: string): string | undefined {
  const key = parseRepoRemote(remote);
  return key !== undefined && parseRepoRemote(key) === key ? key : undefined;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isCounts(value: unknown): value is InboxCounts {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const v = value as Record<string, unknown>;
  return ['matching', 'high_impact', 'unmapped', 'stale_assigned'].every(
    (k) => typeof v[k] === 'number' && Number.isInteger(v[k]) && (v[k] as number) >= 0
  );
}

/** Keyed by the repository and by who is asking, so switching client or server never shows another account's counts. */
function cacheFile(repo: string, scope: string): string {
  const hash = createHash('sha256').update(`${scope}\n${repo}`).digest('hex').slice(0, 32);
  return path.join(configDir(), 'cache', 'inbox', `${hash}.json`);
}

async function readCache(file: string): Promise<CacheEntry | undefined> {
  try {
    const parsed = JSON.parse(await fs.readFile(file, 'utf8')) as Partial<CacheEntry>;
    if (typeof parsed.checked_at !== 'string') {
      return undefined;
    }
    const answered = isCounts(parsed.counts) && typeof parsed.fetched_at === 'string';
    return {
      checked_at: parsed.checked_at,
      ...(answered ? { counts: parsed.counts, fetched_at: parsed.fetched_at } : {}),
    };
  } catch {
    return undefined;
  }
}

async function writeCache(file: string, entry: CacheEntry): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await atomicWriteFile(file, `${JSON.stringify(entry)}\n`, 0o600);
}

/**
 * The one line the session start shows, or `undefined` when there is nothing to show. With nothing
 * matched yet but some optimizations not matched to any repo (every optimization, for a client with
 * no repository access), it still nudges, so the review that maps them is not silent forever.
 */
export function inboxLine(counts: InboxCounts): string | undefined {
  if (counts.matching < 1) {
    if (counts.unmapped < 1) {
      return undefined;
    }
    const [subject, pronoun] =
      counts.unmapped === 1 ? ["1 Coolhand optimization isn't", 'it'] : [`${counts.unmapped} Coolhand optimizations aren't`, 'them'];
    return `${subject} matched to a repo yet. Run the coolhand-triage skill to review ${pronoun}.`;
  }
  const details: string[] = [];
  if (counts.high_impact > 0) {
    details.push(`${counts.high_impact} high impact`);
  }
  if (counts.stale_assigned > 0) {
    details.push(`${counts.stale_assigned} assigned and stale`);
  }
  const subject = counts.matching === 1 ? '1 Coolhand optimization applies' : `${counts.matching} Coolhand optimizations apply`;
  const parenthetical = details.length > 0 ? ` (${details.join(', ')})` : '';
  const unmapped = counts.unmapped > 0 ? `, ${counts.unmapped} not yet matched to a repo` : '';
  return `${subject} to this repo${parenthetical}${unmapped}. Run the coolhand-triage skill.`;
}

function render(line: string, counts: InboxCounts, hookOutput: InboxHookOutput): string {
  if (hookOutput === 'claude') {
    return `${JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: line } })}\n`;
  }
  if (hookOutput === 'json') {
    return `${JSON.stringify({ ...counts, message: line })}\n`;
  }
  return `${line}\n`;
}

/** Launches `__inbox-refresh` detached, so the session never waits on the network. */
function spawnRefresh(repo: string, clientId: string | undefined, spawnFn: typeof spawn): void {
  const cliPath = process.argv[1];
  if (!cliPath) {
    throw new Error('no script path to run the background refresh with');
  }
  const args = [cliPath, '__inbox-refresh', '--repo', repo, ...(clientId ? ['--client-id', clientId] : [])];
  const child = spawnFn(process.execPath, args, {
    detached: true,
    stdio: 'ignore',
    // Out of the repository being opened, like the auto-updater; the child gets the absolute config dir a relative override would break.
    cwd: os.homedir(),
    env: { ...process.env, COOLHAND_CONFIG_DIR: path.resolve(configDir()) },
    windowsHide: true,
  });
  child.on('error', () => {
    // Best-effort: the next session start past the interval tries again.
  });
  child.unref();
}

async function resolveRepo(opts: InboxOptions, deps: InboxDeps): Promise<string | undefined> {
  let remote = opts.repo;
  if (remote === undefined) {
    try {
      remote = await (deps.gitRemote ?? gitOriginUrl)();
    } catch {
      throw new Error("no 'origin' remote here (not a git repository, or it has no origin)");
    }
  }
  const repo = normalizeRepoRemote(remote);
  if (!repo) {
    await logHookEvent('inbox: the git remote is not one this command can match; nothing shown.');
  }
  return repo;
}

async function showInbox(opts: InboxOptions, deps: InboxDeps): Promise<void> {
  const repo = await resolveRepo(opts, deps);
  if (!repo) {
    return;
  }
  const creds = credentials(opts.clientId, await loadConfig());
  const now = (deps.now ?? Date.now)();
  const file = cacheFile(repo, creds.scope);
  const entry = await readCache(file);

  const fetched = entry?.fetched_at ? Date.parse(entry.fetched_at) : Number.NaN;
  const shown = entry?.counts && !Number.isNaN(fetched) && now - fetched < INBOX_SHOW_FOR_MS ? entry.counts : undefined;
  const line = shown ? inboxLine(shown) : undefined;
  if (shown && line) {
    (deps.write ?? ((text) => process.stdout.write(text)))(render(line, shown, opts.hookOutput ?? 'plain'));
  }

  const checked = entry ? Date.parse(entry.checked_at) : Number.NaN;
  // A checked_at in the future (clock change) must not suppress refreshes indefinitely.
  if (Number.isNaN(checked) || checked > now || now - checked >= INBOX_REFRESH_AFTER_MS) {
    // Stamped before spawning so that session starts a moment apart do not each launch a refresh.
    await writeCache(file, {
      checked_at: new Date(now).toISOString(),
      ...(entry?.counts && entry.fetched_at ? { counts: entry.counts, fetched_at: entry.fetched_at } : {}),
    });
    spawnRefresh(repo, creds.clientId, deps.spawnFn ?? spawn);
  }
}

/**
 * Hook entrypoint (a Claude Code `SessionStart` hook, or by hand): prints one line about the
 * optimizations that apply to this repository, read from a local cache so it returns at once, and
 * refreshes that cache in a detached process when it is older than `INBOX_REFRESH_AFTER_MS`.
 * Never waits on the network. A hook's output reaches the agent, so this ALWAYS exits 0 and prints
 * nothing but the line: every failure goes to `~/.coolhand/capture-turns/hook.log`.
 */
export async function run(opts: InboxOptions, deps: InboxDeps = {}): Promise<number> {
  try {
    await showInbox(opts, deps);
  } catch (err) {
    await logHookEvent(`inbox failed: ${errorMessage(err)}`);
  }
  return ExitCode.OK;
}

interface Credentials {
  key: string;
  baseUrl: string;
  /** The stored client the key belongs to; absent for the `COOLHAND_PRIVATE_KEY` fallback. */
  clientId?: string;
  /** Who the cache entry is for. */
  scope: string;
}

function credentials(clientId: string | undefined, cfg: ConfigFile): Credentials {
  const client = selectStoredClient(cfg, clientId);
  const wanted = process.env.COOLHAND_CLIENT_ID;
  // selectStoredClient ignores an env client that is not stored (right for public reads); a private key must not come from another client.
  if (clientId === undefined && wanted && client?.client_id !== wanted) {
    throw new CliError('CLIENT_NOT_FOUND', `COOLHAND_CLIENT_ID names a client that is not stored.`);
  }
  if (client) {
    if (!client.private_key) {
      throw new CliError('NO_PRIVATE_KEY', "No private key configured. Run 'coolhand login --scope private' first.");
    }
    return { key: client.private_key, baseUrl: client.base_url, clientId: client.client_id, scope: `${client.base_url}\n${client.client_id}` };
  }
  // Zero-config fallback, as for the other private-key commands: only with no stored clients at all.
  const envKey = process.env.COOLHAND_PRIVATE_KEY;
  if (envKey && Object.keys(cfg.clients).length === 0) {
    // The hash keeps two env keys apart; the cache file name is itself a hash of this, so the key is never exposed.
    return { key: envKey, baseUrl: DEFAULT_BASE_URL, scope: `${DEFAULT_BASE_URL}\nenv:${createHash('sha256').update(envKey).digest('hex').slice(0, 16)}` };
  }
  throw new CliError('NOT_CONFIGURED', 'No client selected: run coolhand login --scope private, or pass --client-id.');
}

async function fetchCounts(repo: string, { key, baseUrl }: Credentials, fetchFn: typeof fetch): Promise<InboxCounts> {
  // The same scheme rule coolhand-node enforces on every other call: https, or http only for localhost.
  let origin: URL;
  try {
    origin = new URL(baseUrl);
  } catch {
    throw new CliError('INVALID_BASE_URL', 'The stored base_url is not a URL.');
  }
  if (!isAllowedBaseUrlScheme(origin)) {
    throw new CliError('INVALID_BASE_URL', `Refusing to send the API key to ${origin.protocol}//${origin.host}: https is required (http only for localhost).`);
  }
  const url = new URL(`${baseUrl.replace(/\/+$/, '')}/api/v2/optimizations/inbox`);
  url.searchParams.set('repo', repo);
  // redirect: 'error' keeps the key from following a redirect to a host that was never approved.
  const response = await fetchFn(url, {
    headers: { 'X-API-Key': key, Accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(INBOX_REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(response.status === 401 ? 'the private key was rejected (HTTP 401)' : `server answered HTTP ${response.status}`);
  }
  const body: unknown = await response.json();
  if (!isCounts(body)) {
    throw new Error('the response was not the four counts');
  }
  return { matching: body.matching, high_impact: body.high_impact, unmapped: body.unmapped, stale_assigned: body.stale_assigned };
}

/** Hidden `__inbox-refresh` command, run detached by `run`: fetch the counts and replace the cache entry. Silent, always exits 0. */
export async function refresh(opts: InboxOptions, deps: InboxDeps = {}): Promise<number> {
  try {
    const repo = opts.repo ? normalizeRepoRemote(opts.repo) : undefined;
    if (!repo) {
      throw new Error('--repo is required');
    }
    const creds = credentials(opts.clientId, await loadConfig());
    const counts = await fetchCounts(repo, creds, deps.fetchFn ?? fetch);
    const at = new Date((deps.now ?? Date.now)()).toISOString();
    await writeCache(cacheFile(repo, creds.scope), { checked_at: at, counts, fetched_at: at });
  } catch (err) {
    await logHookEvent(`inbox refresh failed: ${errorMessage(err)}`);
  }
  return ExitCode.OK;
}

/** `--flag value` and `--flag=value` for the flags this command takes; anything else is an error. */
export function parseInboxArgs(argv: string[]): InboxOptions {
  const opts: InboxOptions = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const eq = arg.indexOf('=');
    const name = eq >= 0 ? arg.slice(0, eq) : arg;
    if (name === '--repo-auto') {
      if (eq >= 0) {
        throw new CliError('INVALID_ARGS', '--repo-auto takes no value');
      }
      opts.repoAuto = true;
      continue;
    }
    if (name !== '--repo' && name !== '--hook-output' && name !== '--client-id') {
      throw new CliError('INVALID_ARGS', `inbox does not take ${name}`);
    }
    const value = eq >= 0 ? arg.slice(eq + 1) : argv[++i];
    if (!value) {
      throw new CliError('INVALID_ARGS', `${name} requires a value`);
    }
    if (name === '--repo') {
      opts.repo = value;
    } else if (name === '--client-id') {
      opts.clientId = value;
    } else if ((HOOK_OUTPUTS as readonly string[]).includes(value)) {
      opts.hookOutput = value as InboxHookOutput;
    } else {
      throw new CliError('INVALID_ARGS', `--hook-output must be one of ${HOOK_OUTPUTS.join(', ')}`);
    }
  }
  if (opts.repo !== undefined && opts.repoAuto) {
    throw new CliError('INVALID_ARGS', '--repo and --repo-auto cannot be combined');
  }
  return opts;
}

/**
 * Both entrypoints below take the raw arguments after the command name and run from `bin.ts`
 * without loading the rest of the CLI. Run by a hook (stdin is not a terminal) a bad flag only goes
 * to the log, because it must not print into the agent's context; a person at a terminal sees it.
 */
async function withParsedArgs(
  argv: string[],
  command: string,
  fallbackClientId: string | undefined,
  go: (opts: InboxOptions) => Promise<number>
): Promise<number> {
  let opts: InboxOptions;
  try {
    opts = parseInboxArgs(argv);
  } catch (err) {
    if (process.stdin.isTTY) {
      logger.info(`Error: ${(err as Error).message} [INVALID_ARGS]`);
      return ExitCode.USER_ERROR;
    }
    await logHookEvent(`${command}: ${(err as Error).message}`);
    return ExitCode.OK;
  }
  return go({ ...opts, clientId: opts.clientId ?? fallbackClientId });
}

export function runInboxCommand(argv: string[], fallbackClientId?: string): Promise<number> {
  return withParsedArgs(argv, 'inbox', fallbackClientId, (opts) => run(opts));
}

export function runInboxRefreshCommand(argv: string[], fallbackClientId?: string): Promise<number> {
  return withParsedArgs(argv, 'inbox refresh', fallbackClientId, (opts) => refresh(opts));
}
