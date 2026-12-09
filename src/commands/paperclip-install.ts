import { promises as fs } from 'fs';
import * as os from 'os';
import { CliError, ExitCode } from '../errors.js';
import { logger, stripAnsiEscapes } from '../logger.js';
import { loadConfig, resolveClientForDryRun } from '../config.js';
import { PaperclipClient, type PaperclipHealth, type PlannedCall } from '../paperclip/client.js';
import {
  deletePaperclipConfig,
  loadPaperclipConfig,
  paperclipConfigPath,
  savePaperclipConfig,
} from '../paperclip/config.js';
import { PACKAGE_VERSION } from '../version.js';
import { DEFAULT_BASE_URL, type PaperclipInstallOptions } from '../types.js';

const DEFAULT_PAPERCLIP_URL = 'http://127.0.0.1:3100';
const BOARD_KEY_ENV = 'COOLHAND_PAPERCLIP_BOARD_KEY';

const AGENT_NAME = 'Coolhand';
const MANAGED_BY = 'coolhand-cli';
/** The line that marks a routine or secret as this command's. Agents carry `metadata.managed_by`; these two only have a description. */
const MANAGED_LINE = `Managed-By: ${MANAGED_BY}`;
const AGENT_TITLE = 'Coolhand optimization sync';
const ROUTINE_TITLE = 'Coolhand optimization sync';
const PROJECT_NAME = 'Coolhand optimizations';
const SECRET_KEY = 'coolhand_private_key';
/** The variable the CLI already reads for a private key when no client is stored. */
const SECRET_ENV = 'COOLHAND_PRIVATE_KEY';
const SCHEDULE_LABEL = 'coolhand-daily';
const WEBHOOK_LABEL = 'coolhand-webhook';
const DAILY_CRON = '0 9 * * *';
const SKILLS_REPO = 'Coolhand-Labs/skills';
const DEFAULT_SKILLS = ['coolhand-triage'];
const DEFAULT_DAILY_CAP = 3;
/** A hung heartbeat would keep its run live, so later routine fires would coalesce into it. */
const AGENT_TIMEOUT_SEC = 600;
const READY_TIMEOUT_MS = 30_000;
const READY_POLL_MS = 1_000;
/** Adapters that run no local process of their own, so an `env` binding on them reaches nothing. */
const ADAPTERS_WITHOUT_ENV = new Set(['http', 'openclaw_gateway']);
/** skills/import makes Paperclip fetch from GitHub, which can be slow. */
const REQUEST_TIMEOUT_MS = 120_000;

interface Named {
  id: string;
  name: string;
  status?: string;
}

interface EnvBinding {
  type?: string;
  secretId?: string;
  version?: string | number;
}

interface AgentRecord extends Named {
  adapterType?: string;
  adapterConfig?: { env?: Record<string, EnvBinding> } & Record<string, unknown>;
  title?: string | null;
  reportsTo?: string | null;
  metadata?: { managed_by?: string } | null;
  runtimeConfig?: { heartbeat?: { enabled?: boolean } } | null;
  lifecycleState?: string;
  lifecycleError?: string | null;
}

interface SecretRecord {
  id: string;
  key: string;
  status?: string;
  description?: string | null;
}

interface TriggerRecord {
  id: string;
  kind: string;
  label?: string | null;
  enabled?: boolean;
  archived?: boolean;
}

interface RoutineRecord {
  id: string;
  title: string;
  description?: string | null;
  status?: string;
  projectId?: string | null;
  assigneeAgentId?: string | null;
  concurrencyPolicy?: string;
  catchUpPolicy?: string;
  triggers?: TriggerRecord[];
}

/** The agent this command created (not a user's own agent that happens to share the name). */
function isManaged(agent: AgentRecord): boolean {
  return agent.adapterType === 'process' && agent.metadata?.managed_by === MANAGED_BY;
}

/** The description with the mark added as its own line (kept as it was when it already has one). */
const withMark = (description: string | null | undefined): string => (isMarked(description) ? (description ?? '') : `${(description ?? '').trimEnd()}${description ? '\n\n' : ''}${MANAGED_LINE}`);

const isMarked = (description: string | null | undefined): boolean => (description ?? '').split('\n').some((line) => line.trim() === MANAGED_LINE);

interface Owned<T> {
  owned?: T;
  /** Has no mark: made by a version that did not mark its routines and secrets (recognised by the id the install recorded), or taken over with --adopt. */
  unmarked?: boolean;
  /** Taken over because of --adopt, not because anything recorded it as this install's. */
  adopted?: boolean;
}

/**
 * Which of the same-named candidates this command created: one carrying the mark, else (an install from before
 * the mark existed) the one the saved settings or the Coolhand agent point at by id. A name alone proves nothing.
 */
function ownedBy<T extends { id: string; description?: string | null }>(candidates: T[], recordedId: string | undefined, adopt = false): Owned<T> {
  // The recorded id first: the mark is only a line of text, so a marked look-alike must not displace the object the install recorded.
  const recorded = recordedId ? candidates.find((c) => c.id === recordedId) : undefined;
  if (recorded) {
    return { owned: recorded, unmarked: !isMarked(recorded.description) };
  }
  const marked = candidates.find((c) => isMarked(c.description));
  if (marked) {
    return { owned: marked };
  }
  // --adopt is the user saying the one unmarked object is theirs to hand over; with several there is no telling which.
  return adopt && candidates.length === 1 ? { owned: candidates[0], unmarked: true, adopted: true } : {};
}

/** The secret the Coolhand agent's environment is bound to. */
function boundSecretId(agent: AgentRecord | undefined): string | undefined {
  const ref = (agent?.adapterConfig?.env as Record<string, { secretId?: string }> | undefined)?.[SECRET_ENV];
  return typeof ref?.secretId === 'string' ? ref.secretId : undefined;
}

function liveSecrets(secrets: SecretRecord[]): SecretRecord[] {
  return secrets.filter((s) => s.key === SECRET_KEY && s.status !== 'deleted');
}

function liveRoutines(routines: RoutineRecord[]): RoutineRecord[] {
  return routines.filter((r) => r.title === ROUTINE_TITLE && r.status !== 'archived');
}

const refuse = (kind: 'secret' | 'routine', what: string, count: number, adopt: boolean): CliError =>
  new CliError(
    'PAPERCLIP_ERROR',
    adopt && count > 1
      ? `${count} ${kind}s (${what}) already exist that this command did not create, so --adopt cannot tell which one to take over. Rename or remove the others in Paperclip, then run install again.`
      : `A ${what} already exists that this command did not create (it has no "${MANAGED_LINE}" mark and is not the one recorded by an earlier install). Rename or remove it in Paperclip, or run install again with --adopt to take it over (${kind === 'secret' ? 'its value is replaced with the Coolhand private key' : 'its project and assignee are set to this install'}).`
  );

interface SkillRecord {
  key: string;
  sourceRef?: string | null;
}

type Verb = 'create' | 'update' | 'unchanged' | 'remove' | 'absent';

interface Action {
  resource: string;
  action: Verb;
  name: string;
  id?: string;
  note?: string;
}

interface Report {
  actions: Action[];
  warnings: string[];
  notes: string[];
  webhook?: { url: string; secret: string };
}

interface Outcome {
  report: Report;
  client: PaperclipClient;
}

export interface InstallDeps {
  /** Path recorded as the agent command; defaults to the running CLI entry point. */
  binPath?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pick<T extends Named>(items: T[], ref: string, what: string): T {
  const live = items.filter((i) => i.status !== 'terminated' && i.status !== 'archived');
  const byId = live.find((i) => i.id === ref);
  if (byId) {
    return byId;
  }
  const byName = live.filter((i) => i.name.toLowerCase() === ref.toLowerCase());
  if (byName.length === 1) {
    return byName[0];
  }
  if (byName.length > 1) {
    const ids = byName.map((i) => `  ${i.id}`).join('\n');
    throw new CliError('INVALID_ARGS', `More than one ${what} is named "${ref}"; pass its id instead:\n${ids}`);
  }
  throw new CliError('INVALID_ARGS', `No ${what} "${ref}" found in this Paperclip.`);
}

/** `ref` is what the user passed (an error if missing); `savedId` is from the last install and is dropped quietly if it is gone. */
async function resolveCompany(client: PaperclipClient, ref: string | undefined, savedId: string | undefined): Promise<Named> {
  const companies = await client.get<Named[]>('/api/companies');
  if (ref) {
    return pick(companies, ref, 'company');
  }
  const live = companies.filter((c) => c.status !== 'archived');
  const saved = live.find((c) => c.id === savedId);
  if (saved) {
    return saved;
  }
  if (live.length === 1) {
    return live[0];
  }
  const list = live.map((c) => `  ${c.id}  ${c.name}`).join('\n');
  throw new CliError('INVALID_ARGS', `Pass --company (id or name). Companies on this Paperclip:\n${list}`);
}

/** The absolute path the Paperclip server will run. A throwaway npx cache path would break on the next run. */
export async function resolveCoolhandCommand(binPath: string | undefined = process.argv[1]): Promise<string> {
  if (!binPath) {
    throw new CliError('PAPERCLIP_ERROR', 'Cannot tell where the coolhand command is installed.');
  }
  const real = await fs.realpath(binPath);
  if (/[\\/](_npx|dlx|dlx-[^\\/]+|bunx-[^\\/]+)[\\/]/.test(real)) {
    throw new CliError(
      'PAPERCLIP_ERROR',
      'coolhand is running from a temporary npx/dlx cache. Install it globally first (npm install -g coolhand-cli), then run `coolhand paperclip install` again.'
    );
  }
  return real;
}

async function resolvePrivateKey(opts: PaperclipInstallOptions): Promise<{ key: string; baseUrl: string }> {
  const cfg = await loadConfig();
  // Tolerant of no stored client at all, so COOLHAND_PRIVATE_KEY (as for the MCP commands) and --dry-run still work.
  const entry = await resolveClientForDryRun(cfg, opts.clientId);
  if (entry) {
    if (!entry.private_key) {
      if (opts.dryRun) {
        return { key: '<private key>', baseUrl: entry.base_url };
      }
      throw new CliError('NO_PRIVATE_KEY', "No private key configured. Run 'coolhand login --scope private' first.");
    }
    return { key: entry.private_key, baseUrl: entry.base_url };
  }
  const envKey = process.env[SECRET_ENV];
  if (envKey) {
    return { key: envKey, baseUrl: DEFAULT_BASE_URL };
  }
  if (opts.dryRun) {
    return { key: '<private key>', baseUrl: DEFAULT_BASE_URL };
  }
  throw new CliError('NOT_CONFIGURED', 'Not logged in. Run `coolhand login --scope private` to authenticate.');
}

async function connect(opts: PaperclipInstallOptions, url: string): Promise<{ client: PaperclipClient; health: PaperclipHealth }> {
  const token = process.env[BOARD_KEY_ENV];
  const client = new PaperclipClient({
    baseUrl: url,
    token,
    dryRun: opts.dryRun,
    timeoutMs: REQUEST_TIMEOUT_MS,
    allowUntestedVersion: opts.allowUntestedVersion,
  });
  const health = await client.checkVersion();
  if (!token && health.deploymentMode !== 'local_trusted') {
    throw new CliError(
      'PAPERCLIP_ERROR',
      `This Paperclip is not in local_trusted mode, so install needs a board key. Run \`paperclipai auth login\` and export the key as ${BOARD_KEY_ENV}.`
    );
  }
  return { client, health };
}

function addAction(report: Report, action: Action): void {
  report.actions.push(action);
}

/** `ref` is what the user passed (an error if missing); `savedId` is from the last install and is dropped quietly if it is gone. */
async function ensureProject(
  client: PaperclipClient,
  companyId: string,
  ref: string | undefined,
  savedId: string | undefined,
  report: Report
): Promise<Named> {
  const projects = await client.get<Array<Named & { visibility?: string; archivedAt?: string | null }>>(`/api/companies/${companyId}/projects`);
  const live = projects.filter((p) => !p.archivedAt);
  if (ref) {
    const project = pick(live, ref, 'project');
    const visibility = live.find((p) => p.id === project.id)?.visibility;
    if (visibility === 'private') {
      report.warnings.push(`Project "${project.name}" is private; the heartbeat may not be able to read its issues. Use an open project.`);
    }
    addAction(report, { resource: 'project', action: 'unchanged', name: project.name, id: project.id });
    return project;
  }
  const existing = live.find((p) => p.id === savedId) ?? live.find((p) => p.name === PROJECT_NAME);
  if (existing) {
    addAction(report, { resource: 'project', action: 'unchanged', name: existing.name, id: existing.id });
    return existing;
  }
  const created = await client.post<Named>(`/api/companies/${companyId}/projects`, {
    name: PROJECT_NAME,
    description: 'Coolhand optimizations handed to your coding agents.',
    visibility: 'open',
  });
  addAction(report, { resource: 'project', action: 'create', name: PROJECT_NAME, id: created.id });
  return { id: created.id, name: PROJECT_NAME };
}

/** Refuses, before anything is written, when the secret key is taken by a secret this command did not create. */
async function findSecret(client: PaperclipClient, companyId: string, agent: AgentRecord | undefined, adopt: boolean): Promise<Owned<SecretRecord>> {
  const candidates = liveSecrets(await client.get<SecretRecord[]>(`/api/companies/${companyId}/secrets`));
  const found = ownedBy(candidates, boundSecretId(agent), adopt);
  if (candidates.length > 0 && !found.owned) {
    throw refuse('secret', `secret with the key "${SECRET_KEY}"`, candidates.length, adopt);
  }
  return found;
}

async function ensureSecret(client: PaperclipClient, companyId: string, key: string, found: Owned<SecretRecord>, report: Report): Promise<string> {
  const existing = found.owned;
  if (existing) {
    // The stored value can't be read back, so re-running always refreshes it from the stored client.
    await client.post(`/api/secrets/${existing.id}/rotate`, { value: key });
    if (found.unmarked) {
      // Stamped so the next install and uninstall recognise it without --adopt.
      await client.patch(`/api/secrets/${existing.id}`, { description: withMark(existing.description) });
    }
    addAction(report, { resource: 'secret', action: 'update', name: SECRET_KEY, id: existing.id, note: found.unmarked ? (found.adopted ? 'adopted with --adopt: value replaced with the Coolhand key, and marked as managed' : 'adopted: made by an older version without a mark, and the Coolhand agent uses it; now marked as managed') : undefined });
    return existing.id;
  }
  const created = await client.post<{ id: string }>(`/api/companies/${companyId}/secrets`, {
    name: 'Coolhand private key',
    key: SECRET_KEY,
    value: key,
    description: `Coolhand private key used by the Coolhand agent.\n\n${MANAGED_LINE}`,
  });
  addAction(report, { resource: 'secret', action: 'create', name: SECRET_KEY, id: created.id });
  return created.id;
}

const secretRef = (secretId: string): EnvBinding => ({ type: 'secret_ref', secretId, version: 'latest' });

function desiredAgent(command: string, secretId: string, leadId: string): Record<string, unknown> {
  return {
    name: AGENT_NAME,
    role: 'general',
    title: AGENT_TITLE,
    reportsTo: leadId,
    capabilities: 'Syncs Coolhand optimizations into Paperclip issues. Runs a command; uses no model.',
    adapterType: 'process',
    adapterConfig: {
      command,
      args: ['paperclip', 'heartbeat'],
      cwd: os.homedir(),
      timeoutSec: AGENT_TIMEOUT_SEC,
      env: { [SECRET_ENV]: secretRef(secretId) },
    },
    // The routine drives the agent, not Paperclip's own timer.
    runtimeConfig: { heartbeat: { enabled: false } },
    metadata: { managed_by: MANAGED_BY, cli_version: PACKAGE_VERSION },
  };
}

function agentMatches(agent: AgentRecord, desired: Record<string, unknown>): boolean {
  const want = desired.adapterConfig as Record<string, unknown>;
  const have = agent.adapterConfig ?? {};
  const ref = have.env?.[SECRET_ENV];
  const wantRef = (want.env as Record<string, EnvBinding>)[SECRET_ENV];
  return (
    have.command === want.command &&
    JSON.stringify(have.args) === JSON.stringify(want.args) &&
    have.cwd === want.cwd &&
    have.timeoutSec === want.timeoutSec &&
    ref?.secretId === wantRef.secretId &&
    ref?.version === wantRef.version &&
    agent.runtimeConfig?.heartbeat?.enabled === false &&
    agent.title === desired.title &&
    agent.reportsTo === desired.reportsTo
  );
}

/** Paperclip's own check of a process command, as readable text (errors and warnings only). */
async function commandProblems(client: PaperclipClient, companyId: string, config: unknown): Promise<{ failed: boolean; detail: string }> {
  const test = await client.post<{ status?: string; checks?: Array<{ level: string; message: string }> }>(
    `/api/companies/${companyId}/adapters/process/test-environment`,
    { adapterConfig: config }
  );
  const detail = (test.checks ?? [])
    .filter((c) => c.level === 'error' || c.level === 'warn')
    .map((c) => ` ${stripAnsiEscapes(c.message)}`)
    .join('');
  return { failed: test.status === 'fail', detail };
}

const COMMAND_HINT = 'The command must be executable by the user running Paperclip, and `node` must be on that user\'s PATH.';

/** A new or retried agent is verified by Paperclip in the background; wait for it, and explain a failure. */
async function waitUntilReady(client: PaperclipClient, companyId: string, agent: AgentRecord, config: unknown): Promise<AgentRecord> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  for (;;) {
    const current = await client.get<AgentRecord>(`/api/agents/${agent.id}`);
    if (current.lifecycleError) {
      const { detail } = await commandProblems(client, companyId, config).catch(() => ({ detail: '' }));
      throw new CliError(
        'PAPERCLIP_ERROR',
        `Paperclip could not verify the "${AGENT_NAME}" agent (${stripAnsiEscapes(current.lifecycleError)}).${detail} ${COMMAND_HINT}`
      );
    }
    if (!current.lifecycleState || current.lifecycleState === 'ready') {
      return current;
    }
    if (Date.now() > deadline) {
      throw new CliError('PAPERCLIP_ERROR', `Paperclip did not finish preparing the "${AGENT_NAME}" agent within ${READY_TIMEOUT_MS / 1000}s (state: ${current.lifecycleState}).`);
    }
    await sleep(READY_POLL_MS);
  }
}

/** Paperclip treats agent names as taken regardless of case. */
function isNamedCoolhand(agent: AgentRecord): boolean {
  return agent.name.toLowerCase() === AGENT_NAME.toLowerCase() && agent.status !== 'terminated';
}

/** The live agent this command created, found by its mark (not its name, which someone may have changed). */
function liveManagedAgent(agents: AgentRecord[], savedId: string | undefined): AgentRecord | undefined {
  const managed = agents.filter((a) => isManaged(a) && a.status !== 'terminated');
  return managed.find((a) => a.id === savedId) ?? managed[0];
}

/** Like `liveManagedAgent`, but refuses (before anything is written) when another agent already has the Coolhand name. */
function findManagedAgent(agents: AgentRecord[], savedId: string | undefined): AgentRecord | undefined {
  const managed = liveManagedAgent(agents, savedId);
  if (!managed && agents.some(isNamedCoolhand)) {
    throw new CliError('PAPERCLIP_ERROR', `An agent named "${AGENT_NAME}" already exists that this command did not create; rename it before installing.`);
  }
  return managed;
}

async function ensureAgent(
  client: PaperclipClient,
  companyId: string,
  existing: AgentRecord | undefined,
  command: string,
  secretId: string,
  leadId: string,
  report: Report
): Promise<AgentRecord> {
  const desired = desiredAgent(command, secretId, leadId);
  let agent: AgentRecord;
  let verifying = false;
  if (!existing) {
    agent = await client.post<AgentRecord>(`/api/companies/${companyId}/agents`, desired);
    verifying = true;
    addAction(report, { resource: 'agent', action: 'create', name: AGENT_NAME, id: agent.id });
  } else {
    agent = existing;
    if (agentMatches(existing, desired)) {
      addAction(report, { resource: 'agent', action: 'unchanged', name: AGENT_NAME, id: existing.id });
    } else {
      if (existing.status === 'pending_approval') {
        throw new CliError('PAPERCLIP_ERROR', `The "${AGENT_NAME}" agent is waiting for board approval, and Paperclip does not allow changing its configuration until then. Approve it in Paperclip, then run install again.`);
      }
      // The name is only set on create: a person may have renamed the agent since.
      const changes = { ...desired };
      delete changes.name;
      await client.patch(`/api/agents/${existing.id}`, { ...changes, replaceAdapterConfig: true });
      addAction(report, { resource: 'agent', action: 'update', name: AGENT_NAME, id: existing.id });
    }
    if (existing.lifecycleError) {
      // An earlier run left it stuck in verification. Retry after any config fix so the new command is the one checked.
      await client.post(`/api/agents/${existing.id}/lifecycle/retry`, {});
      verifying = true;
    }
  }
  if (client.dryRun) {
    return agent;
  }
  if (verifying) {
    agent = await waitUntilReady(client, companyId, agent, desired.adapterConfig);
  } else {
    // Paperclip does not re-verify an agent whose config was edited, so check the command here.
    const { failed, detail } = await commandProblems(client, companyId, desired.adapterConfig);
    if (failed) {
      throw new CliError('PAPERCLIP_ERROR', `Paperclip cannot run the "${AGENT_NAME}" command.${detail} ${COMMAND_HINT}`);
    }
  }
  if (agent.status === 'paused') {
    report.warnings.push(`The "${AGENT_NAME}" agent is paused in Paperclip; resume it so the routine can run.`);
  }
  if (agent.status === 'pending_approval') {
    report.warnings.push(`The "${AGENT_NAME}" agent is waiting for board approval in Paperclip; approve it so the routine can run.`);
  }
  return agent;
}

/** A binding to this install's secret, whatever version it is pinned to. */
function isBoundTo(binding: EnvBinding | undefined, secretId: string): boolean {
  return binding?.type === 'secret_ref' && binding.secretId === secretId;
}

/**
 * Binds (or, with `want` false, removes) the Coolhand secret on the lead agent's environment. Paperclip replaces
 * the whole `env` object on an update, so the lead's other variables are sent back as read (plain values come
 * back as a placeholder that the server restores); the agent is read again first, so an edit made while install
 * was working is not undone. Only a binding to this install's secret is ever changed. Returns whether the lead
 * is bound afterwards.
 */
async function ensureLeadKey(client: PaperclipClient, listed: AgentRecord, secretId: string, want: boolean, report: Report): Promise<boolean> {
  const lead = await client.get<AgentRecord>(`/api/agents/${listed.id}`);
  const env = { ...(lead.adapterConfig?.env ?? {}) };
  const current = env[SECRET_ENV];
  const ours = isBoundTo(current, secretId);
  const name = `${SECRET_ENV} on lead agent ${lead.name}`;
  if (want && ours && current?.version === 'latest') {
    addAction(report, { resource: 'binding', action: 'unchanged', name, id: lead.id });
    return true;
  }
  if (want && current !== undefined && !ours) {
    report.warnings.push(`The lead agent "${lead.name}" already has its own ${SECRET_ENV} setting; it was left unchanged, so it does not use the key stored here.`);
    return false;
  }
  if (!want && !ours) {
    return false;
  }
  if (want) {
    env[SECRET_ENV] = secretRef(secretId);
  } else {
    delete env[SECRET_ENV];
  }
  const updated = await client.patch<AgentRecord>(`/api/agents/${lead.id}`, { adapterConfig: { env } });
  if (!client.dryRun && want && !isBoundTo(updated?.adapterConfig?.env?.[SECRET_ENV], secretId)) {
    throw new CliError('PAPERCLIP_ERROR', `Paperclip did not keep the ${SECRET_ENV} binding on the lead agent "${lead.name}" (adapter ${lead.adapterType ?? 'unknown'}).`);
  }
  addAction(report, { resource: 'binding', action: want ? (ours ? 'update' : 'create') : 'remove', name, id: lead.id });
  return want;
}

/** Removes this install's key binding from every agent except the Coolhand agent and `keepId` (found by the binding, so it needs no saved settings). */
async function unbindLeads(client: PaperclipClient, agents: AgentRecord[], secretId: string, keepId: string | undefined, report: Report): Promise<void> {
  for (const agent of agents.filter((a) => a.id !== keepId && !isManaged(a) && a.status !== 'terminated' && isBoundTo(a.adapterConfig?.env?.[SECRET_ENV], secretId))) {
    await ensureLeadKey(client, agent, secretId, false, report);
  }
}

/** Short commit for the report; a full 40-hex string would be masked by the logger as a token. */
function pinnedNote(sourceRef: string | null | undefined): string | undefined {
  return sourceRef ? `pinned to commit ${sourceRef.slice(0, 12)}` : undefined;
}

async function ensureSkills(client: PaperclipClient, companyId: string, leadId: string, names: string[], report: Report): Promise<void> {
  const installed = await client.get<SkillRecord[]>(`/api/companies/${companyId}/skills`);
  const keys: string[] = [];
  for (const name of names) {
    const wantKey = `${SKILLS_REPO}/${name}`.toLowerCase();
    // An existing skill is left where it is: re-importing would move its pinned commit.
    const have = installed.find((s) => s.key.toLowerCase() === wantKey);
    if (have) {
      keys.push(have.key);
      addAction(report, { resource: 'skill', action: 'unchanged', name, note: pinnedNote(have.sourceRef) });
      continue;
    }
    const res = await client.post<{ imported?: SkillRecord[]; warnings?: string[] }>(`/api/companies/${companyId}/skills/import`, {
      source: `${SKILLS_REPO}/${name}`,
    });
    if (client.dryRun) {
      keys.push(wantKey);
      addAction(report, { resource: 'skill', action: 'create', name });
      continue;
    }
    const imported = res.imported?.find((s) => s.key.toLowerCase() === wantKey);
    if (!imported) {
      const why = (res.warnings ?? []).join('; ') || 'Paperclip imported nothing';
      throw new CliError('PAPERCLIP_ERROR', `Paperclip did not import skill "${name}" from ${SKILLS_REPO}: ${why}`);
    }
    keys.push(imported.key);
    addAction(report, { resource: 'skill', action: 'create', name, note: pinnedNote(imported.sourceRef) });
    report.warnings.push(...(res.warnings ?? []));
  }
  const synced = await client.post<{ warnings?: string[] }>(`/api/agents/${leadId}/skills/sync`, { mode: 'add', desiredSkills: keys });
  report.warnings.push(...(synced.warnings ?? []));
}

function routineMatches(routine: RoutineRecord, projectId: string, agentId: string): boolean {
  return (
    routine.projectId === projectId &&
    routine.assigneeAgentId === agentId &&
    routine.concurrencyPolicy === 'coalesce_if_active' &&
    routine.catchUpPolicy === 'skip_missed'
  );
}

interface RoutineState {
  id: string;
  created: boolean;
  triggers: TriggerRecord[];
}

/** Refuses, before anything is written, when a routine with the Coolhand title exists that this command did not create. */
async function findRoutine(client: PaperclipClient, companyId: string, savedId: string | undefined, adopt: boolean): Promise<Owned<RoutineRecord>> {
  const candidates = liveRoutines(await client.get<RoutineRecord[]>(`/api/companies/${companyId}/routines`));
  const found = ownedBy(candidates, savedId, adopt);
  if (candidates.length > 0 && !found.owned) {
    throw refuse('routine', `routine named "${ROUTINE_TITLE}"`, candidates.length, adopt);
  }
  return found;
}

async function ensureRoutine(
  client: PaperclipClient,
  companyId: string,
  projectId: string,
  agentId: string,
  found: Owned<RoutineRecord>,
  report: Report
): Promise<RoutineState> {
  const existing = found.owned;
  const desired = {
    projectId,
    assigneeAgentId: agentId,
    concurrencyPolicy: 'coalesce_if_active',
    catchUpPolicy: 'skip_missed',
  };
  if (!existing) {
    const created = await client.post<{ id: string }>(`/api/companies/${companyId}/routines`, {
      title: ROUTINE_TITLE,
      description: `Runs \`coolhand paperclip heartbeat\`, which turns Coolhand optimizations into issues for the lead agent.\n\n${MANAGED_LINE}`,
      priority: 'medium',
      status: 'active',
      ...desired,
    });
    addAction(report, { resource: 'routine', action: 'create', name: ROUTINE_TITLE, id: created.id });
    return { id: created.id, created: true, triggers: [] };
  }
  if (existing.status === 'paused') {
    report.warnings.push(`The "${ROUTINE_TITLE}" routine is paused in Paperclip; resume it for the schedule to fire.`);
  }
  const note = found.unmarked ? (found.adopted ? 'adopted with --adopt, and marked as managed' : 'adopted: made by an older version without a mark, and recorded in the saved settings; now marked as managed') : undefined;
  const patch = { ...(routineMatches(existing, projectId, agentId) ? {} : desired), ...(found.unmarked ? { description: withMark(existing.description) } : {}) };
  if (Object.keys(patch).length === 0) {
    addAction(report, { resource: 'routine', action: 'unchanged', name: ROUTINE_TITLE, id: existing.id, note });
  } else {
    await client.patch(`/api/routines/${existing.id}`, patch);
    addAction(report, { resource: 'routine', action: 'update', name: ROUTINE_TITLE, id: existing.id, note });
  }
  return { id: existing.id, created: false, triggers: existing.triggers ?? [] };
}

async function ensureTriggers(client: PaperclipClient, routine: RoutineState, webhook: boolean, report: Report): Promise<void> {
  const has = (label: string): TriggerRecord | undefined => routine.triggers.find((t) => t.label === label && !t.archived);

  const schedule = has(SCHEDULE_LABEL);
  if (schedule) {
    addAction(report, { resource: 'trigger', action: 'unchanged', name: SCHEDULE_LABEL, id: schedule.id });
    if (schedule.enabled === false) {
      report.warnings.push(`The "${SCHEDULE_LABEL}" schedule trigger is disabled in Paperclip; enable it there for the routine to run.`);
    }
  } else {
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const created = await client.post<{ trigger?: { id: string } }>(`/api/routines/${routine.id}/triggers`, {
      kind: 'schedule',
      label: SCHEDULE_LABEL,
      cronExpression: DAILY_CRON,
      timezone,
    });
    addAction(report, { resource: 'trigger', action: 'create', name: SCHEDULE_LABEL, id: created.trigger?.id, note: `daily at 09:00 ${timezone}` });
  }

  if (!webhook) {
    return;
  }
  const existing = has(WEBHOOK_LABEL);
  if (existing) {
    addAction(report, { resource: 'trigger', action: 'unchanged', name: WEBHOOK_LABEL, id: existing.id, note: 'its secret cannot be read back; rotate it in Paperclip if lost' });
    return;
  }
  const created = await client.post<{ trigger?: { id: string }; secretMaterial?: { webhookUrl?: string; webhookSecret?: string } | null }>(
    `/api/routines/${routine.id}/triggers`,
    { kind: 'webhook', label: WEBHOOK_LABEL, signingMode: 'bearer' }
  );
  addAction(report, { resource: 'trigger', action: 'create', name: WEBHOOK_LABEL, id: created.trigger?.id });
  const material = created.secretMaterial;
  if (material?.webhookUrl && material.webhookSecret) {
    report.webhook = { url: material.webhookUrl, secret: material.webhookSecret };
  } else if (!client.dryRun) {
    report.warnings.push('Paperclip did not return the webhook URL and secret; rotate the trigger\'s secret in Paperclip to get new ones.');
  }
}

async function install(opts: PaperclipInstallOptions, deps: InstallDeps): Promise<Outcome> {
  const saved = await loadPaperclipConfig();
  if (!opts.leadAgent) {
    throw new CliError('INVALID_ARGS', '--lead-agent is required: the agent (id or name) that implements optimizations.');
  }
  const url = opts.paperclipUrl ?? saved?.paperclip_url ?? DEFAULT_PAPERCLIP_URL;
  const dailyCap = opts.dailyCap ?? saved?.daily_cap ?? DEFAULT_DAILY_CAP;
  const command = await resolveCoolhandCommand(deps.binPath);
  const { key, baseUrl: coolhandBaseUrl } = await resolvePrivateKey(opts);
  const { client, health } = await connect(opts, url);
  const report: Report = { actions: [], warnings: [], notes: [] };

  // Saved ids are only meaningful for the company they came from (ids are UUIDs, so a different server never matches).
  const company = await resolveCompany(client, opts.company, saved?.company_id);
  const sameCompany = saved?.company_id === company.id;
  if (saved && !sameCompany) {
    const server = saved.paperclip_url === client.baseUrl ? '' : ` --paperclip-url ${saved.paperclip_url}`;
    report.warnings.push(`Saved settings pointed at another Paperclip company (${saved.company_id}) and ${opts.dryRun ? 'would now' : 'now'} point at this one; that install is still in place (remove it with --uninstall --company ${saved.company_id}${server}).`);
  }
  const agents = await client.get<AgentRecord[]>(`/api/companies/${company.id}/agents`);
  const lead = pick(agents, opts.leadAgent, 'agent');
  const existingAgent = findManagedAgent(agents, sameCompany ? saved?.agent_id : undefined);
  if (lead.id === existingAgent?.id || isManaged(lead)) {
    throw new CliError('INVALID_ARGS', `--lead-agent must be the agent that implements optimizations, not the "${AGENT_NAME}" agent itself.`);
  }
  if (opts.bindKeyToLead && ADAPTERS_WITHOUT_ENV.has(lead.adapterType ?? '')) {
    throw new CliError('INVALID_ARGS', `--bind-key-to-lead cannot work: the lead agent "${lead.name}" uses the ${lead.adapterType} adapter, which takes no environment variables.`);
  }
  if (opts.bindKeyToLead && lead.status === 'pending_approval') {
    throw new CliError('PAPERCLIP_ERROR', `The lead agent "${lead.name}" is waiting for board approval, and Paperclip does not allow changing its configuration until then. Approve it in Paperclip, then run install again.`);
  }
  // Both are looked up (and refused if foreign) before anything is written, so a name clash leaves no half install.
  const foundSecret = await findSecret(client, company.id, existingAgent, opts.adopt === true);
  const foundRoutine = await findRoutine(client, company.id, sameCompany ? saved?.routine_id : undefined, opts.adopt === true);
  const project = await ensureProject(client, company.id, opts.project, sameCompany ? saved?.project_id : undefined, report);
  const secretId = await ensureSecret(client, company.id, key, foundSecret, report);
  const agent = await ensureAgent(client, company.id, existingAgent, command, secretId, lead.id, report);
  await ensureSkills(client, company.id, lead.id, opts.skills ?? DEFAULT_SKILLS, report);
  const leadBound = await ensureLeadKey(client, lead, secretId, opts.bindKeyToLead === true, report);
  await unbindLeads(client, agents, secretId, lead.id, report);
  if (leadBound) {
    report.notes.push(`The lead agent "${lead.name}" will be able to read the Coolhand private key (${SECRET_ENV} in its environment); it can read everything for this client. Re-run without --bind-key-to-lead to remove it.`);
  } else if (!opts.bindKeyToLead) {
    const how = ADAPTERS_WITHOUT_ENV.has(lead.adapterType ?? '')
      ? `its ${lead.adapterType} adapter takes no environment variables, so it needs a credential another way`
      : '--bind-key-to-lead gives it this one (it can read everything for this client)';
    report.notes.push(`Install gave the lead agent "${lead.name}" no Coolhand key, so claim-optimization, complete-optimization and close-optimization only work if it has one of its own for this client; ${how}. See docs/paperclip.md.`);
  }
  report.notes.push(`Install never attaches a repository to the project "${project.name}". If it has no workspace yet, attach the repository as the project's workspace in Paperclip (or use --project with a project that has one) before the lead agent can triage or implement.`);
  const routine = await ensureRoutine(client, company.id, project.id, agent.id, foundRoutine, report);
  await ensureTriggers(client, routine, opts.webhook === true, report);

  if (opts.dryRun) {
    addAction(report, { resource: 'file', action: saved ? 'update' : 'create', name: paperclipConfigPath() });
  } else {
    await savePaperclipConfig({
      version: 1,
      paperclip_url: client.baseUrl,
      company_id: company.id,
      project_id: project.id,
      lead_agent_id: lead.id,
      agent_id: agent.id,
      routine_id: routine.id,
      secret_key: SECRET_KEY,
      coolhand_base_url: coolhandBaseUrl,
      daily_cap: dailyCap,
      parent_issue_cadence: 'weekly',
      cli_version: PACKAGE_VERSION,
      paperclip_version: health.version as string,
      installed_at: new Date().toISOString(),
    });
  }
  return { report, client };
}

async function terminateAndDelete(client: PaperclipClient, agent: AgentRecord, report: Report): Promise<void> {
  await client.post(`/api/agents/${agent.id}/terminate`, {});
  if (client.dryRun) {
    await client.delete(`/api/agents/${agent.id}`);
    addAction(report, { resource: 'agent', action: 'remove', name: AGENT_NAME, id: agent.id });
    return;
  }
  const deadline = Date.now() + READY_TIMEOUT_MS;
  for (;;) {
    // Paperclip only deletes once its termination has fully completed, which trails the `terminated` status.
    const current = await client.get<AgentRecord>(`/api/agents/${agent.id}`);
    if (current.status === 'terminated' && (!current.lifecycleState || current.lifecycleState === 'terminated')) {
      break;
    }
    if (Date.now() > deadline) {
      addAction(report, { resource: 'agent', action: 'remove', name: AGENT_NAME, id: agent.id, note: 'terminating; not deleted yet' });
      report.warnings.push(`The "${AGENT_NAME}" agent is still terminating; delete it in Paperclip once it has stopped.`);
      return;
    }
    await sleep(READY_POLL_MS);
  }
  try {
    await client.delete(`/api/agents/${agent.id}`);
    addAction(report, { resource: 'agent', action: 'remove', name: AGENT_NAME, id: agent.id });
  } catch (err) {
    // Paperclip 2026.1023.0 answers the delete of a terminated agent with 500. The agent stays terminated; that is a warning, not an error.
    addAction(report, { resource: 'agent', action: 'remove', name: AGENT_NAME, id: agent.id, note: 'terminated; Paperclip would not delete it (see https://github.com/Coolhand-Labs/coolhand-cli/blob/main/docs/paperclip.md#uninstall)' });
    report.warnings.push(`Could not delete the terminated agent: ${(err as Error).message}`);
  }
}

async function uninstall(opts: PaperclipInstallOptions): Promise<Outcome> {
  const saved = await loadPaperclipConfig();
  const url = opts.paperclipUrl ?? saved?.paperclip_url ?? DEFAULT_PAPERCLIP_URL;
  const { client } = await connect(opts, url);
  const report: Report = { actions: [], warnings: [], notes: [] };
  const company = await resolveCompany(client, opts.company, saved?.company_id);

  const sameCompany = saved?.company_id === company.id;
  const candidates = liveRoutines(await client.get<RoutineRecord[]>(`/api/companies/${company.id}/routines`));
  const { owned: routine, unmarked: unmarkedRoutine } = ownedBy(candidates, sameCompany ? saved?.routine_id : undefined);
  if (routine) {
    for (const trigger of routine.triggers ?? []) {
      await client.delete(`/api/routine-triggers/${trigger.id}`);
    }
    // Paperclip has no routine delete: archiving (and unassigning, so the agent can be deleted) is the removal.
    await client.patch(`/api/routines/${routine.id}`, { status: 'archived', assigneeAgentId: null });
    addAction(report, { resource: 'routine', action: 'remove', name: ROUTINE_TITLE, id: routine.id, note: unmarkedRoutine ? 'archived; made by an older version without a mark, and recorded in the saved settings' : 'archived' });
  } else {
    addAction(report, { resource: 'routine', action: 'absent', name: ROUTINE_TITLE });
    if (candidates.length > 0) {
      report.warnings.push(`A routine named "${ROUTINE_TITLE}" exists that this command did not create (no "${MANAGED_LINE}" mark); it was left alone.`);
    }
  }

  const agents = await client.get<AgentRecord[]>(`/api/companies/${company.id}/agents`);
  const agent = liveManagedAgent(agents, saved?.agent_id);
  const boundSecret = boundSecretId(agent);
  if (agent) {
    await terminateAndDelete(client, agent, report);
  } else {
    addAction(report, { resource: 'agent', action: 'absent', name: AGENT_NAME });
    if (agents.some(isNamedCoolhand)) {
      report.warnings.push(`An agent named "${AGENT_NAME}" exists that this command did not create; it was left alone.`);
    }
  }

  const secretCandidates = liveSecrets(await client.get<SecretRecord[]>(`/api/companies/${company.id}/secrets`));
  const { owned: secret, unmarked: unmarkedSecret } = ownedBy(secretCandidates, boundSecret);
  if (secret) {
    await unbindLeads(client, agents, secret.id, undefined, report);
    await client.delete(`/api/secrets/${secret.id}`);
    addAction(report, { resource: 'secret', action: 'remove', name: SECRET_KEY, id: secret.id, note: unmarkedSecret ? 'made by an older version without a mark, and the Coolhand agent used it' : undefined });
  } else {
    addAction(report, { resource: 'secret', action: 'absent', name: SECRET_KEY });
    if (secretCandidates.length > 0) {
      report.warnings.push(`A secret with the key "${SECRET_KEY}" exists that this command did not create (no "${MANAGED_LINE}" mark, and the Coolhand agent does not use it); it was left alone.`);
    }
  }

  // Only the install in the saved company is tracked; removing a different one leaves the saved settings alone.
  if (saved && saved.company_id === company.id) {
    if (opts.dryRun) {
      addAction(report, { resource: 'file', action: 'remove', name: paperclipConfigPath() });
    } else {
      await deletePaperclipConfig();
      report.notes.push(`Removed ${paperclipConfigPath()}.`);
    }
  } else if (saved && !opts.dryRun) {
    report.notes.push(`Kept ${paperclipConfigPath()}: it belongs to a different install.`);
  }
  return { report, client };
}

const PAST: Record<Verb, string> = { create: 'created', update: 'updated', unchanged: 'unchanged', remove: 'removed', absent: 'not found' };
const FUTURE: Record<Verb, string> = { create: 'would create', update: 'would update', unchanged: 'unchanged', remove: 'would remove', absent: 'not found' };

function printReport(opts: PaperclipInstallOptions, report: Report, calls: PlannedCall[], extra: Record<string, unknown>): void {
  if (opts.json) {
    logger.json({ ok: true, dry_run: opts.dryRun === true, ...extra, actions: report.actions, planned_calls: opts.dryRun ? calls : undefined, warnings: report.warnings, notes: report.notes, webhook: report.webhook });
    return;
  }
  const words = opts.dryRun ? FUTURE : PAST;
  if (opts.dryRun) {
    logger.info('Dry run: nothing was changed. Planned changes:');
  }
  for (const a of report.actions) {
    const id = a.id ? ` (${a.id})` : '';
    const note = a.note ? `: ${a.note}` : '';
    logger.info(`  ${words[a.action]} ${a.resource} "${a.name}"${id}${note}`);
  }
  if (opts.dryRun) {
    logger.info('Planned API calls:');
    for (const c of calls) {
      logger.info(`  ${c.method} ${c.path}${c.body === undefined ? '' : ` ${JSON.stringify(c.body)}`}`);
    }
  }
  for (const w of report.warnings) {
    logger.warn(`Warning: ${w}`);
  }
  if (report.webhook) {
    // Shown once: Paperclip cannot return the secret again. Written directly because logger.info masks long hex strings.
    process.stdout.write(`Webhook URL: ${stripAnsiEscapes(report.webhook.url)}\nWebhook secret (shown once; send as "Authorization: Bearer <secret>"): ${stripAnsiEscapes(report.webhook.secret)}\n`);
  }
  for (const n of report.notes) {
    logger.info(n);
  }
  if (!opts.dryRun && !opts.uninstall) {
    logger.info(`Saved settings to ${paperclipConfigPath()}.`);
    logger.info('The stored Coolhand private key is also visible to anything running as the Paperclip server\'s user.');
  }
}

export async function run(opts: PaperclipInstallOptions, deps: InstallDeps = {}): Promise<number> {
  if (opts.dailyCap !== undefined && (!Number.isInteger(opts.dailyCap) || opts.dailyCap < 1)) {
    throw new CliError('INVALID_ARGS', '--daily-cap must be a positive integer');
  }
  const outcome = opts.uninstall ? await uninstall(opts) : await install(opts, deps);
  printReport(opts, outcome.report, outcome.client.plannedCalls, { paperclip_url: outcome.client.baseUrl });
  return ExitCode.OK;
}
