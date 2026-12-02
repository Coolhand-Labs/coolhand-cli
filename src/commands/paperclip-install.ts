import { promises as fs } from 'fs';
import * as os from 'os';
import { CliError, ExitCode } from '../errors.js';
import { logger, stripAnsiEscapes } from '../logger.js';
import { loadConfig, resolveClientForDryRun } from '../config.js';
import { PaperclipClient, redactBody, type PaperclipHealth, type PlannedCall } from '../paperclip/client.js';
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

interface Named {
  id: string;
  name: string;
  status?: string;
}

interface AgentRecord extends Named {
  adapterType?: string;
  adapterConfig?: Record<string, unknown>;
  title?: string | null;
  reportsTo?: string | null;
  lifecycleState?: string;
  lifecycleError?: string | null;
}

interface TriggerRecord {
  id: string;
  kind: string;
  label?: string | null;
  archived?: boolean;
}

interface RoutineRecord {
  id: string;
  title: string;
  status?: string;
  projectId?: string | null;
  assigneeAgentId?: string | null;
  concurrencyPolicy?: string;
  catchUpPolicy?: string;
  triggers?: TriggerRecord[];
}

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

async function resolveCompany(client: PaperclipClient, ref: string | undefined): Promise<Named> {
  const companies = await client.get<Named[]>('/api/companies');
  if (ref) {
    return pick(companies, ref, 'company');
  }
  const live = companies.filter((c) => c.status !== 'archived');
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
  if (/[\\/]_npx[\\/]/.test(real)) {
    throw new CliError(
      'PAPERCLIP_ERROR',
      'coolhand is running from a temporary npx cache. Install it globally first (npm install -g coolhand-cli), then run `coolhand paperclip install` again.'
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

async function ensureProject(client: PaperclipClient, companyId: string, ref: string | undefined, report: Report): Promise<Named> {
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
  const existing = live.find((p) => p.name === PROJECT_NAME);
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

async function ensureSecret(client: PaperclipClient, companyId: string, key: string, report: Report): Promise<string> {
  const secrets = await client.get<Array<{ id: string; key: string; status?: string }>>(`/api/companies/${companyId}/secrets`);
  const existing = secrets.find((s) => s.key === SECRET_KEY && s.status !== 'deleted');
  if (existing) {
    // The stored value can't be read back, so re-running always refreshes it from the stored client.
    await client.post(`/api/secrets/${existing.id}/rotate`, { value: key });
    addAction(report, { resource: 'secret', action: 'update', name: SECRET_KEY, id: existing.id });
    return existing.id;
  }
  const created = await client.post<{ id: string }>(`/api/companies/${companyId}/secrets`, {
    name: 'Coolhand private key',
    key: SECRET_KEY,
    value: key,
    description: 'Coolhand private key used by the Coolhand agent (managed by coolhand-cli).',
  });
  addAction(report, { resource: 'secret', action: 'create', name: SECRET_KEY, id: created.id });
  return created.id;
}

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
      env: { [SECRET_ENV]: { type: 'secret_ref', secretId, version: 'latest' } },
    },
    // The routine drives the agent, not Paperclip's own timer.
    runtimeConfig: { heartbeat: { enabled: false } },
    metadata: { managed_by: 'coolhand-cli', cli_version: PACKAGE_VERSION },
  };
}

function agentMatches(agent: AgentRecord, desired: Record<string, unknown>): boolean {
  const want = desired.adapterConfig as Record<string, unknown>;
  const have = agent.adapterConfig ?? {};
  const ref = (have.env as Record<string, { secretId?: string }> | undefined)?.[SECRET_ENV];
  const wantRef = (want.env as Record<string, { secretId?: string }>)[SECRET_ENV];
  return (
    have.command === want.command &&
    JSON.stringify(have.args) === JSON.stringify(want.args) &&
    have.cwd === want.cwd &&
    have.timeoutSec === want.timeoutSec &&
    ref?.secretId === wantRef.secretId &&
    agent.title === desired.title &&
    agent.reportsTo === desired.reportsTo
  );
}

async function waitUntilReady(client: PaperclipClient, companyId: string, agent: AgentRecord, config: unknown): Promise<AgentRecord> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  for (;;) {
    const current = await client.get<AgentRecord>(`/api/agents/${agent.id}`);
    if (current.lifecycleError) {
      throw await verifyFailure(client, companyId, current, config);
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

async function verifyFailure(client: PaperclipClient, companyId: string, agent: AgentRecord, config: unknown): Promise<CliError> {
  let detail = '';
  try {
    const test = await client.post<{ checks?: Array<{ level: string; message: string }> }>(
      `/api/companies/${companyId}/adapters/process/test-environment`,
      { adapterConfig: config }
    );
    detail = (test.checks ?? [])
      .filter((c) => c.level === 'error' || c.level === 'warn')
      .map((c) => ` ${c.message}`)
      .join('');
  } catch {
    // the diagnostic is best effort
  }
  return new CliError(
    'PAPERCLIP_ERROR',
    `Paperclip could not verify the "${AGENT_NAME}" agent (${agent.lifecycleError}).${detail} The command must be executable by the user running Paperclip.`
  );
}

async function ensureAgent(
  client: PaperclipClient,
  companyId: string,
  command: string,
  secretId: string,
  leadId: string,
  report: Report
): Promise<AgentRecord> {
  const agents = await client.get<AgentRecord[]>(`/api/companies/${companyId}/agents`);
  const existing = agents.find((a) => a.name === AGENT_NAME && a.status !== 'terminated');
  const desired = desiredAgent(command, secretId, leadId);
  if (existing && existing.adapterType !== 'process') {
    throw new CliError('PAPERCLIP_ERROR', `An agent named "${AGENT_NAME}" already exists and is not a process agent; rename it before installing.`);
  }
  let agent: AgentRecord;
  if (!existing) {
    const created = await client.post<AgentRecord>(`/api/companies/${companyId}/agents`, desired);
    addAction(report, { resource: 'agent', action: 'create', name: AGENT_NAME, id: created.id });
    agent = created;
  } else if (agentMatches(existing, desired)) {
    addAction(report, { resource: 'agent', action: 'unchanged', name: AGENT_NAME, id: existing.id });
    agent = existing;
  } else {
    await client.patch(`/api/agents/${existing.id}`, { ...desired, replaceAdapterConfig: true });
    addAction(report, { resource: 'agent', action: 'update', name: AGENT_NAME, id: existing.id });
    agent = existing;
  }
  if (client.dryRun) {
    return agent;
  }
  const ready = await waitUntilReady(client, companyId, agent, desired.adapterConfig);
  if (ready.status === 'pending_approval') {
    report.warnings.push(`The "${AGENT_NAME}" agent is waiting for board approval in Paperclip; approve it so the routine can run.`);
  }
  return ready;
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

async function ensureRoutine(client: PaperclipClient, companyId: string, projectId: string, agentId: string, report: Report): Promise<{ id: string }> {
  const routines = await client.get<RoutineRecord[]>(`/api/companies/${companyId}/routines`);
  const existing = routines.find((r) => r.title === ROUTINE_TITLE && r.status !== 'archived');
  const desired = {
    projectId,
    assigneeAgentId: agentId,
    concurrencyPolicy: 'coalesce_if_active',
    catchUpPolicy: 'skip_missed',
  };
  if (!existing) {
    const created = await client.post<{ id: string }>(`/api/companies/${companyId}/routines`, {
      title: ROUTINE_TITLE,
      description: 'Runs `coolhand paperclip heartbeat`, which turns Coolhand optimizations into issues for the lead agent.',
      priority: 'medium',
      status: 'active',
      ...desired,
    });
    addAction(report, { resource: 'routine', action: 'create', name: ROUTINE_TITLE, id: created.id });
    return created;
  }
  if (routineMatches(existing, projectId, agentId)) {
    addAction(report, { resource: 'routine', action: 'unchanged', name: ROUTINE_TITLE, id: existing.id });
  } else {
    await client.patch(`/api/routines/${existing.id}`, desired);
    addAction(report, { resource: 'routine', action: 'update', name: ROUTINE_TITLE, id: existing.id });
  }
  return existing;
}

async function ensureTriggers(client: PaperclipClient, routineId: string, webhook: boolean, isNewRoutine: boolean, report: Report): Promise<void> {
  const triggers = isNewRoutine ? [] : ((await client.get<RoutineRecord>(`/api/routines/${routineId}`)).triggers ?? []);
  const has = (label: string): TriggerRecord | undefined => triggers.find((t) => t.label === label && !t.archived);

  const schedule = has(SCHEDULE_LABEL);
  if (schedule) {
    addAction(report, { resource: 'trigger', action: 'unchanged', name: SCHEDULE_LABEL, id: schedule.id });
  } else {
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const created = await client.post<{ trigger?: { id: string } }>(`/api/routines/${routineId}/triggers`, {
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
    `/api/routines/${routineId}/triggers`,
    { kind: 'webhook', label: WEBHOOK_LABEL, signingMode: 'bearer' }
  );
  addAction(report, { resource: 'trigger', action: 'create', name: WEBHOOK_LABEL, id: created.trigger?.id });
  const material = created.secretMaterial;
  if (material?.webhookUrl && material.webhookSecret) {
    report.webhook = { url: material.webhookUrl, secret: material.webhookSecret };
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
  const report: Report = { actions: [], warnings: [] };

  const company = await resolveCompany(client, opts.company ?? saved?.company_id);
  const agents = await client.get<Named[]>(`/api/companies/${company.id}/agents`);
  const lead = pick(agents, opts.leadAgent, 'agent');
  const project = await ensureProject(client, company.id, opts.project ?? saved?.project_id, report);
  const secretId = await ensureSecret(client, company.id, key, report);
  const agent = await ensureAgent(client, company.id, command, secretId, lead.id, report);
  await ensureSkills(client, company.id, lead.id, opts.skills ?? DEFAULT_SKILLS, report);
  const routine = await ensureRoutine(client, company.id, project.id, agent.id, report);
  await ensureTriggers(client, routine.id, opts.webhook === true, report.actions.some((a) => a.resource === 'routine' && a.action === 'create'), report);

  if (!opts.dryRun) {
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
    if ((await client.get<AgentRecord>(`/api/agents/${agent.id}`)).status === 'terminated') {
      break;
    }
    if (Date.now() > deadline) {
      report.warnings.push(`The "${AGENT_NAME}" agent is still terminating; delete it in Paperclip once it has stopped.`);
      return;
    }
    await sleep(READY_POLL_MS);
  }
  try {
    await client.delete(`/api/agents/${agent.id}`);
    addAction(report, { resource: 'agent', action: 'remove', name: AGENT_NAME, id: agent.id });
  } catch (err) {
    // Paperclip refuses to delete an agent that issues still point at; those issues are left alone on purpose.
    addAction(report, { resource: 'agent', action: 'remove', name: AGENT_NAME, id: agent.id, note: 'terminated; kept because issues still reference it' });
    report.warnings.push(`Could not delete the terminated agent: ${(err as Error).message}`);
  }
}

async function uninstall(opts: PaperclipInstallOptions): Promise<Outcome> {
  const saved = await loadPaperclipConfig();
  const url = opts.paperclipUrl ?? saved?.paperclip_url ?? DEFAULT_PAPERCLIP_URL;
  const { client } = await connect(opts, url);
  const report: Report = { actions: [], warnings: [] };
  const company = await resolveCompany(client, opts.company ?? saved?.company_id);

  const routines = await client.get<RoutineRecord[]>(`/api/companies/${company.id}/routines`);
  const routine = routines.find((r) => r.title === ROUTINE_TITLE && r.status !== 'archived');
  if (routine) {
    const full = await client.get<RoutineRecord>(`/api/routines/${routine.id}`);
    for (const trigger of full.triggers ?? []) {
      await client.delete(`/api/routine-triggers/${trigger.id}`);
    }
    // Paperclip has no routine delete: archiving (and unassigning, so the agent can be deleted) is the removal.
    await client.patch(`/api/routines/${routine.id}`, { status: 'archived', assigneeAgentId: null });
    addAction(report, { resource: 'routine', action: 'remove', name: ROUTINE_TITLE, id: routine.id, note: 'archived' });
  } else {
    addAction(report, { resource: 'routine', action: 'absent', name: ROUTINE_TITLE });
  }

  const agents = await client.get<AgentRecord[]>(`/api/companies/${company.id}/agents`);
  const agent = agents.find((a) => a.name === AGENT_NAME && a.status !== 'terminated');
  if (agent) {
    await terminateAndDelete(client, agent, report);
  } else {
    addAction(report, { resource: 'agent', action: 'absent', name: AGENT_NAME });
  }

  const secrets = await client.get<Array<{ id: string; key: string }>>(`/api/companies/${company.id}/secrets`);
  const secret = secrets.find((s) => s.key === SECRET_KEY);
  if (secret) {
    await client.delete(`/api/secrets/${secret.id}`);
    addAction(report, { resource: 'secret', action: 'remove', name: SECRET_KEY, id: secret.id });
  } else {
    addAction(report, { resource: 'secret', action: 'absent', name: SECRET_KEY });
  }

  if (!opts.dryRun) {
    await deletePaperclipConfig();
  }
  return { report, client };
}

const PAST: Record<Verb, string> = { create: 'created', update: 'updated', unchanged: 'unchanged', remove: 'removed', absent: 'not found' };
const FUTURE: Record<Verb, string> = { create: 'would create', update: 'would update', unchanged: 'unchanged', remove: 'would remove', absent: 'not found' };

function printReport(opts: PaperclipInstallOptions, report: Report, calls: PlannedCall[], extra: Record<string, unknown>): void {
  if (opts.json) {
    logger.json({ ok: true, dry_run: opts.dryRun === true, ...extra, actions: report.actions, planned_calls: opts.dryRun ? calls : undefined, warnings: report.warnings, webhook: report.webhook });
    return;
  }
  const words = opts.dryRun ? FUTURE : PAST;
  if (opts.dryRun) {
    logger.info('Dry run: nothing was changed. Planned changes:');
  }
  for (const a of report.actions) {
    const id = a.id ? ` (${a.id})` : '';
    const note = a.note ? `: ${a.note}` : '';
    logger.info(`  ${words[a.action]} ${a.resource} "${stripAnsiEscapes(a.name)}"${id}${note}`);
  }
  if (opts.dryRun) {
    logger.info('Planned API calls:');
    for (const c of calls) {
      logger.info(`  ${c.method} ${c.path}${c.body === undefined ? '' : ` ${JSON.stringify(redactBody(c.body))}`}`);
    }
  }
  for (const w of report.warnings) {
    logger.warn(`Warning: ${w}`);
  }
  if (report.webhook) {
    // Shown once: Paperclip cannot return the secret again. Written directly because logger.info masks long hex strings.
    process.stdout.write(`Webhook URL: ${report.webhook.url}\nWebhook secret (shown once; send as "Authorization: Bearer <secret>"): ${report.webhook.secret}\n`);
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
