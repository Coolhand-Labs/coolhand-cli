/**
 * `coolhand paperclip heartbeat`: what the Coolhand process agent runs on each routine fire. Plain
 * sync and reconcile code, no LLM: the client's own coding agents decide (triage skill) and implement.
 * Design and limits are in docs/paperclip.md.
 *
 * Every Paperclip call goes through PaperclipClient with the run token; every Coolhand call goes
 * through mcpCall with COOLHAND_PRIVATE_KEY, which wins over any stored client.
 *
 * Whatever happens after the Paperclip version check starts, the run issue (the issue the routine
 * fired) is closed with a comment, or Paperclip runs the command again and the issues pile up.
 *
 * A Paperclip issue is tied to an optimization only by the `Coolhand-Optimization: <id>` line in its
 * description (the line the brief ends with), found with the `?q=` search, which also covers closed
 * issues. Nothing is stored on either side, so a repeated or concurrent run finds the same issues.
 */
import { createHash } from 'crypto';
import { CliError, ExitCode } from '../errors.js';
import { logger, redact, stripAnsiEscapes } from '../logger.js';
import { PaperclipClient, PaperclipHttpError } from '../paperclip/client.js';
import { loadPaperclipConfig, type PaperclipConfig } from '../paperclip/config.js';
import { DEFAULT_BASE_URL, type PaperclipHeartbeatOptions } from '../types.js';
import { mcpCall, type McpCredentials } from './mcp-call.js';
import {
  REASON_CODES,
  assignmentOf,
  describeAssignment,
  isStale,
  optimizationOf,
  reportError,
} from './optimization-handoff.js';

const MARKER = 'Coolhand-Optimization:';
const TRIAGE_LIMIT = 50;
const PAGE_SIZE = 100;
/** Paperclip allows 20 cross-issue writes per run. Every write except closing the run issue is counted, creations too. */
const WRITE_LIMIT = 20;
/** The agent is killed at 10 minutes (install sets the timeout); stop starting new work well before that. */
const RUN_BUDGET_MS = 450_000;
const MAX_COUNT_PAGES = 5;
const ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const STALE_REMINDER_MS = 7 * DAY_MS;
const PARENT_TITLE = 'Coolhand optimizations';
const TRIAGE_TITLE = 'Triage Coolhand optimizations';
const STALE_PREFIX = 'Coolhand: stale assignment';
const CANCELLED_REASON_CODE = 'other';
const PR_URL = /https?:\/\/[^\s<>()"'\]]+\/(?:pull|pulls|merge_requests|pull-requests)\/\d+/;
/** A pull request that ended without merging says nothing about a done issue. */
const ABANDONED_PR_STATUSES = new Set(['closed', 'failed', 'archived']);
const IMPACT_RANK: Record<string, number> = { high_impact: 0, medium_impact: 1, low_impact: 2 };
const COMPLEXITY_RANK: Record<string, number> = { low_complexity: 0, medium_complexity: 1, high_complexity: 2 };

export interface HeartbeatDeps {
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  /** Wall-clock budget for the run in ms; the default leaves Paperclip's 10 minute timeout well clear. */
  budgetMs?: number;
}

interface Issue {
  id: string;
  identifier?: string;
  title?: string;
  description?: string | null;
  status?: string;
  parentId?: string | null;
  createdAt?: string;
  updatedAt?: string;
  createdByAgentId?: string | null;
  deduplicated?: boolean;
  deduplicationReason?: string;
}

interface Comment {
  body?: string;
  createdAt?: string;
  authorAgentId?: string | null;
}

interface WorkProduct {
  type?: string;
  url?: string | null;
  status?: string;
}

type Optimization = Record<string, unknown>;

interface Entry {
  id: string;
  item: Optimization;
  issue?: Issue;
  /** Completed or dismissed in this run: nothing more to do for it. */
  resolved?: boolean;
  /** Progress was just recorded, so the assignment is fresh and needs no stale reminder. */
  claimed?: boolean;
  comments?: Comment[];
}

interface Summary {
  pulled: number;
  total: number;
  weekly_parent?: string;
  triage_issue?: string;
  triage_items: number;
  implementation_issues: string[];
  /** Assigned and waiting for an implementation issue (daily cap or write limit). */
  queued: number;
  claimed: number;
  completed: number;
  dismissed: number;
  stale_reviews: number;
  warnings: string[];
}

interface Context {
  cfg: PaperclipConfig;
  client: PaperclipClient;
  credentials?: McpCredentials;
  clientId?: string;
  agentId: string;
  runId: string;
  now: Date;
  /** Wall-clock time (ms) after which no new work is started. */
  deadline: number;
  dryRun: boolean;
  /** undefined until looked up; null when the run has no issue (an on-demand run). */
  runIssueId?: string | null;
  writesUsed: number;
  summary: Summary;
  plannedCoolhandCalls: Array<{ tool: string; args: Record<string, unknown> }>;
  secrets: string[];
}

/** Ends the work that needs Paperclip writes for this run, without failing it. */
class StopWork extends Error {
  constructor(readonly reason: 'write_limit' | 'lead_paused' | 'out_of_time') {
    super(reason);
  }
}

const STOP_WARNINGS: Record<StopWork['reason'], string> = {
  write_limit: `Stopped at Paperclip's limit of ${WRITE_LIMIT} writes per run; the next heartbeat continues.`,
  lead_paused: 'The lead agent is paused, so no issue could be assigned to it. Resume it in Paperclip; the next heartbeat continues.',
  out_of_time: 'Ran out of time before finishing; the next heartbeat continues.',
};

function ensureTime(ctx: Context): void {
  if (Date.now() > ctx.deadline) {
    throw new StopWork('out_of_time');
  }
}

/** Untrusted text (an optimization title, an assignee name) as one line, so it cannot add lines to an issue, a marker line least of all. */
const oneLine = (text: string): string => stripAnsiEscapes(text).replace(/\s+/g, ' ').trim();

/** The same link, ignoring a trailing slash, a fragment and the case of the host. */
function sameUrl(a: string | undefined, b: string): boolean {
  const norm = (u: string): string => {
    try {
      const url = new URL(u);
      url.hash = '';
      return url.href.replace(/\/+$/, '');
    } catch {
      return u;
    }
  };
  return a !== undefined && norm(a) === norm(b);
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const asList = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const label = (issue: Issue): string => issue.identifier ?? issue.id;

function scrub(ctx: Pick<Context, 'secrets'>, text: string): string {
  return ctx.secrets.reduce((acc, secret) => (secret ? acc.split(secret).join('<redacted>') : acc), redact(text));
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasMarker(description: string | null | undefined, id: string): boolean {
  return new RegExp(`^\\s*${escapeRegExp(MARKER)}\\s*${escapeRegExp(id)}\\s*$`, 'm').test(description ?? '');
}

function mentions(text: string, id: string): boolean {
  return new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(id)}(?![A-Za-z0-9])`).test(text);
}

function isOpen(issue: Issue): boolean {
  return issue.status !== 'done' && issue.status !== 'cancelled';
}

function localDate(d: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The Monday of the current week, in the machine's time zone. */
function weekOf(now: Date): string {
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return localDate(monday);
}

async function prepare(opts: PaperclipHeartbeatOptions, env: NodeJS.ProcessEnv, now: Date, budgetMs: number): Promise<Context> {
  const cfg = await loadPaperclipConfig();
  if (!cfg) {
    throw new CliError('NOT_CONFIGURED', 'No Paperclip settings found. Run `coolhand paperclip install` first; this command is meant to run inside the agent it creates.');
  }
  const need = (name: string): string => {
    const value = env[name];
    if (!value) {
      throw new CliError('INVALID_ARGS', `${name} is not set. This command runs inside a Paperclip agent run (see \`coolhand paperclip install\`).`);
    }
    return value;
  };
  const token = need('PAPERCLIP_API_KEY');
  const runId = need('PAPERCLIP_RUN_ID');
  const agentId = need('PAPERCLIP_AGENT_ID');
  const companyId = env.PAPERCLIP_COMPANY_ID || cfg.company_id;
  if (companyId !== cfg.company_id) {
    throw new CliError('INVALID_ARGS', `This run belongs to Paperclip company ${companyId}, but the saved settings are for ${cfg.company_id}. Run \`coolhand paperclip install\` for this company.`);
  }
  const privateKey = env.COOLHAND_PRIVATE_KEY;
  return {
    cfg,
    client: new PaperclipClient({
      baseUrl: env.PAPERCLIP_API_URL || cfg.paperclip_url,
      token,
      runId,
      dryRun: opts.dryRun,
      allowUntestedVersion: opts.allowUntestedVersion,
    }),
    credentials: privateKey ? { privateKey, baseUrl: cfg.coolhand_base_url || DEFAULT_BASE_URL } : undefined,
    clientId: opts.clientId,
    agentId,
    runId,
    now,
    deadline: Date.now() + budgetMs,
    dryRun: opts.dryRun === true,
    writesUsed: 0,
    summary: { pulled: 0, total: 0, triage_items: 0, implementation_issues: [], queued: 0, claimed: 0, completed: 0, dismissed: 0, stale_reviews: 0, warnings: [] },
    plannedCoolhandCalls: [],
    secrets: [token, privateKey ?? ''],
  };
}

async function findRunIssue(ctx: Context): Promise<string | null> {
  const run = await ctx.client.get<{ issueId?: string | null }>(`/api/heartbeat-runs/${ctx.runId}`);
  return str(run?.issueId) ?? null;
}

function readCoolhand(ctx: Context, tool: string, args: Record<string, unknown>): Promise<unknown> {
  return mcpCall(tool, args, { clientId: ctx.clientId, credentials: ctx.credentials });
}

async function writeCoolhand(ctx: Context, tool: string, args: Record<string, unknown>): Promise<void> {
  if (ctx.dryRun) {
    ctx.plannedCoolhandCalls.push({ tool, args });
    return;
  }
  await readCoolhand(ctx, tool, args);
}

/** Counts one write against the per-run limit; Paperclip's own 429 ends the work the same way. */
async function paperclipWrite<T>(ctx: Context, send: () => Promise<T>): Promise<T> {
  if (ctx.writesUsed >= WRITE_LIMIT) {
    throw new StopWork('write_limit');
  }
  ctx.writesUsed += 1;
  try {
    return await send();
  } catch (err) {
    if (err instanceof PaperclipHttpError && err.status === 429) {
      ctx.writesUsed = WRITE_LIMIT;
      throw new StopWork('write_limit');
    }
    if (err instanceof PaperclipHttpError && err.status === 409 && /paused/i.test(err.message)) {
      throw new StopWork('lead_paused');
    }
    throw err;
  }
}

interface NewIssue {
  title: string;
  description: string;
  parentId: string | null;
  idempotencyKey: string;
}

interface Created {
  issue: Issue;
  created: boolean;
  /** Why Paperclip returned an existing issue instead: the idempotency key, or an open issue with the same title. */
  reason?: string;
}

async function createIssue(ctx: Context, issue: NewIssue): Promise<Created> {
  const body = { ...issue, assigneeAgentId: ctx.cfg.lead_agent_id, projectId: ctx.cfg.project_id };
  const result = await paperclipWrite(ctx, () => ctx.client.post<Issue>(`/api/companies/${ctx.cfg.company_id}/issues`, body));
  return { issue: result, created: result.deduplicated !== true, reason: result.deduplicationReason };
}

async function searchIssues(ctx: Context, query: string): Promise<Issue[]> {
  const params = new URLSearchParams({ q: query, limit: String(PAGE_SIZE) });
  return asList<Issue>(await ctx.client.get(`/api/companies/${ctx.cfg.company_id}/issues?${params}`));
}

/** The issue carrying this optimization's marker line; an open one wins over a done or cancelled one. */
async function findIssue(ctx: Context, id: string): Promise<Issue | undefined> {
  const matches = (await searchIssues(ctx, `${MARKER} ${id}`)).filter((i) => hasMarker(i.description, id));
  const rank = (i: Issue): number => (isOpen(i) ? 0 : i.status === 'done' ? 1 : 2);
  return [...matches].sort((a, b) => rank(a) - rank(b))[0];
}

interface Evidence {
  prUrl?: string;
  /** Status of the pull request work product, when the URL came from one. */
  prStatus?: string;
  comments: Comment[];
}

async function collectEvidence(ctx: Context, issue: Issue): Promise<Evidence> {
  const products = asList<WorkProduct>(await ctx.client.get(`/api/issues/${issue.id}/work-products`));
  const comments = asList<Comment>(await ctx.client.get(`/api/issues/${issue.id}/comments`));
  const product = products.find((p) => p.type === 'pull_request' && str(p.url));
  if (product) {
    return { prUrl: str(product.url), prStatus: product.status, comments };
  }
  for (const comment of comments) {
    // Newest first. Skip our own comments: they quote nothing worth linking.
    const url = comment.authorAgentId === ctx.agentId ? undefined : PR_URL.exec(comment.body ?? '')?.[0];
    if (url) {
      return { prUrl: url, comments };
    }
  }
  return { comments };
}

async function reconcile(ctx: Context, entry: Entry): Promise<void> {
  const { issue, item, id } = entry;
  if (!issue) {
    return;
  }
  const where = `Paperclip issue ${label(issue)}`;
  if (issue.status === 'cancelled') {
    await writeCoolhand(ctx, 'close_optimization', { id, reason_code: CANCELLED_REASON_CODE, explanation: `${where} was cancelled.` });
    ctx.summary.dismissed += 1;
    entry.resolved = true;
    return;
  }
  const evidence = await collectEvidence(ctx, issue);
  entry.comments = evidence.comments;
  const { prUrl } = evidence;
  if (issue.status === 'done' && prUrl && !ABANDONED_PR_STATUSES.has(evidence.prStatus ?? '')) {
    await writeCoolhand(ctx, 'complete_optimization', { id, note: `${where} was marked done; pull request ${prUrl}.`, pr_url: prUrl });
    ctx.summary.completed += 1;
    entry.resolved = true;
  } else if (issue.status !== 'done' && prUrl && !sameUrl(str(assignmentOf(item)?.work_item_url), prUrl)) {
    await writeCoolhand(ctx, 'claim_optimization', { id, work_item_url: prUrl });
    ctx.summary.claimed += 1;
    entry.claimed = true;
  }
}

/** Impact first, then low complexity; the sort is stable, so the server's order breaks ties. */
function byValue(a: Entry, b: Entry): number {
  const rank = (e: Entry): [number, number] => [IMPACT_RANK[str(e.item.impact) ?? ''] ?? 3, COMPLEXITY_RANK[str(e.item.complexity) ?? ''] ?? 3];
  const [ai, ac] = rank(a);
  const [bi, bc] = rank(b);
  return ai - bi || ac - bc;
}

function itemLine(entry: Entry): string {
  const { item, id } = entry;
  const rating = [str(item.impact), str(item.complexity)].filter(Boolean).join(', ');
  const assignment = assignmentOf(item);
  return `- \`${id}\` ${oneLine(str(item.title) ?? '(untitled)')}${rating ? ` (${oneLine(rating)})` : ''}: ${assignment ? oneLine(describeAssignment(assignment)) : 'unassigned'}`;
}

function triageBody(entries: Entry[], cap: number): string {
  const anyStale = entries.some((e) => isStale(e.item));
  return [
    `Coolhand has ${entries.length} ${entries.length === 1 ? 'optimization' : 'optimizations'} that need a decision. Use the coolhand-triage skill. For each one, read it with \`coolhand get-optimization <id>\`, then either:`,
    '',
    `- assign it to be implemented: \`coolhand claim-optimization <id>\`. The next Coolhand heartbeat opens an implementation issue for it (at most ${cap} a day, highest impact and lowest complexity first);`,
    `- dismiss it: \`coolhand close-optimization <id> --reason-code <code>\` (codes: ${REASON_CODES.join(', ')});`,
    '- or leave it for now.',
    ...(anyStale
      ? ['', 'Items marked STALE were assigned 7 or more days ago and are still unresolved. Check whether the work is real (an open pull request or work item), then take it over with `coolhand claim-optimization`, finish it with `coolhand complete-optimization`, or dismiss it.']
      : []),
    '',
    ...entries.map(itemLine),
  ].join('\n');
}

async function findParent(ctx: Context, title: string): Promise<Issue | undefined> {
  return (await searchIssues(ctx, title)).find((i) => i.title === title && !i.parentId);
}

async function triageIssuesOf(ctx: Context, parent: Issue): Promise<Issue[]> {
  return (await searchIssues(ctx, TRIAGE_TITLE)).filter((i) => i.parentId === parent.id && i.title?.startsWith(TRIAGE_TITLE));
}

/**
 * Implementation issues this agent opened in the last 24 hours, across weekly parents. Paperclip lists
 * newest-updated first (checked on the tested version), and an issue is updated when created, so the
 * pages are read until one ends with an issue not updated since the window opened.
 */
async function recentImplementationCount(ctx: Context): Promise<number> {
  const since = ctx.now.getTime() - DAY_MS;
  const marker = new RegExp(`^\\s*${escapeRegExp(MARKER)}`, 'm');
  let count = 0;
  for (let page = 0; page < MAX_COUNT_PAGES; page++) {
    const params = new URLSearchParams({ q: MARKER, limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE) });
    const issues = asList<Issue>(await ctx.client.get(`/api/companies/${ctx.cfg.company_id}/issues?${params}`));
    count += issues.filter((i) => i.createdByAgentId === ctx.agentId && marker.test(i.description ?? '') && Date.parse(i.createdAt ?? '') >= since).length;
    const last = issues[issues.length - 1];
    if (issues.length < PAGE_SIZE || !last || Date.parse(last.updatedAt ?? '') < since) {
      break;
    }
  }
  return count;
}

async function textOfTriageIssues(ctx: Context, issues: Issue[]): Promise<string> {
  const parts: string[] = [];
  for (const issue of issues) {
    parts.push(issue.description ?? '');
    for (const comment of asList<Comment>(await ctx.client.get(`/api/issues/${issue.id}/comments`))) {
      parts.push(comment.body ?? '');
    }
  }
  return parts.join('\n');
}

function implementationTitle(entry: Entry): string {
  const title = oneLine(str(entry.item.title) ?? '').slice(0, 150);
  return `Coolhand optimization ${entry.id}: ${title}`.trim();
}

/** False when there is nothing to open (the optimization has no brief any more), so the next one can take its place. */
async function openImplementationIssue(ctx: Context, entry: Entry, parent: Issue): Promise<boolean> {
  const brief = optimizationOf(await readCoolhand(ctx, 'get_optimization', { id: entry.id })) ?? {};
  const instructions = str(brief.agent_instructions);
  if (!instructions) {
    ctx.summary.warnings.push(`Optimization ${entry.id} has no agent instructions any more (it may have been resolved); skipped.`);
    return false;
  }
  const description = hasMarker(instructions, entry.id) ? instructions : `${instructions.trimEnd()}\n\n${MARKER} ${entry.id}`;
  const { issue, created } = await createIssue(ctx, {
    title: implementationTitle(entry),
    description,
    parentId: parent.id,
    idempotencyKey: `coolhand-optimization:${entry.id}`,
  });
  if (created) {
    ctx.summary.implementation_issues.push(label(issue));
  }
  return true;
}

/** Opens (or reuses) the week's parent and triage issues, and one issue per assigned optimization, within the caps. */
async function createWork(ctx: Context, entries: Entry[]): Promise<void> {
  const live = entries.filter((e) => !e.resolved && !e.issue);
  const needsDecision = live.filter((e) => !assignmentOf(e.item) || isStale(e.item));
  const ready = live.filter((e) => assignmentOf(e.item) && !isStale(e.item) && !assignmentOf(e.item)?.work_item_url).sort(byValue);
  const canEditIssues = Boolean(ctx.runIssueId);

  const week = weekOf(ctx.now);
  const parentTitle = `${PARENT_TITLE} — week of ${week}`;
  let parent = await findParent(ctx, parentTitle);
  const triageIssues = parent ? await triageIssuesOf(ctx, parent) : [];
  const announced = triageIssues.length > 0 ? await textOfTriageIssues(ctx, triageIssues) : '';
  const fresh = needsDecision.filter((e) => !mentions(announced, e.id));

  ensureTime(ctx);
  const capLeft = ready.length > 0 ? Math.max(0, ctx.cfg.daily_cap - (await recentImplementationCount(ctx))) : 0;
  ctx.summary.queued = ready.length;
  if (fresh.length === 0 && capLeft === 0) {
    return;
  }

  try {
    if (!parent) {
      const created = await createIssue(ctx, {
        title: parentTitle,
        description: 'Container for this week\'s Coolhand optimization work, kept up by `coolhand paperclip heartbeat`. It holds a triage issue (optimizations to assign or dismiss) and one issue per assigned optimization.',
        parentId: null,
        idempotencyKey: `coolhand-weekly:${week}`,
      });
      parent = created.issue;
      ctx.summary.weekly_parent = label(parent);
    }

    if (fresh.length > 0) {
      const open = triageIssues.find(isOpen);
      if (open && !canEditIssues) {
        ctx.summary.warnings.push('This run has no issue of its own, so the open triage issue was not updated with new items.');
      } else {
        await announce(ctx, fresh, open, parent, week);
      }
    }

    let opened = 0;
    for (const entry of ready) {
      if (opened >= capLeft) {
        break;
      }
      ensureTime(ctx);
      if (await openImplementationIssue(ctx, entry, parent)) {
        opened += 1;
      }
      ctx.summary.queued -= 1;
    }
  } catch (err) {
    if (!(err instanceof StopWork)) {
      throw err;
    }
    ctx.summary.warnings.push(STOP_WARNINGS[err.reason]);
  }
}

/** Puts new items to decide in front of the lead agent: a comment on the open triage issue, else a new triage issue. */
async function announce(ctx: Context, fresh: Entry[], open: Issue | undefined, parent: Issue, week: string): Promise<void> {
  const body = triageBody(fresh, ctx.cfg.daily_cap);
  const comment = async (issue: Issue): Promise<void> => {
    await paperclipWrite(ctx, () => ctx.client.post(`/api/issues/${issue.id}/comments`, { body }));
    ctx.summary.triage_issue = label(issue);
    ctx.summary.triage_items = fresh.length;
  };
  if (open) {
    await comment(open);
    return;
  }
  const key = createHash('sha1').update(fresh.map((e) => e.id).sort().join(',')).digest('hex').slice(0, 12);
  const created = await createIssue(ctx, {
    title: `${TRIAGE_TITLE} — week of ${week}`,
    description: body,
    parentId: parent.id,
    idempotencyKey: `coolhand-triage:${week}:${key}`,
  });
  if (created.created) {
    ctx.summary.triage_issue = label(created.issue);
    ctx.summary.triage_items = fresh.length;
  } else if (created.reason === 'recent_open_title' && ctx.runIssueId) {
    // An open triage issue the search did not show us (a concurrent run's): add to it instead of dropping the items.
    await comment(created.issue);
  }
}

/** One reminder per issue per week, on the issue that already carries the optimization. */
async function remindAboutStale(ctx: Context, entries: Entry[]): Promise<void> {
  // Without the comments (reconcile failed on this one) there is no telling whether it was reminded already.
  const stale = entries.filter((e) => e.issue && e.comments && !e.resolved && !e.claimed && isStale(e.item));
  if (stale.length > 0 && !ctx.runIssueId) {
    ctx.summary.warnings.push('This run has no issue of its own, so stale assignments were not commented on.');
    return;
  }
  for (const entry of stale) {
    const recent = (entry.comments ?? []).some(
      (c) => c.authorAgentId === ctx.agentId && (c.body ?? '').startsWith(STALE_PREFIX) && ctx.now.getTime() - Date.parse(c.createdAt ?? '') < STALE_REMINDER_MS
    );
    if (recent || !entry.issue) {
      continue;
    }
    if (ctx.writesUsed >= WRITE_LIMIT) {
      if (!ctx.summary.warnings.some((w) => w === STOP_WARNINGS.write_limit)) {
        ctx.summary.warnings.push(`${STOP_WARNINGS.write_limit} Remaining stale reminders wait.`);
      }
      return;
    }
    ensureTime(ctx);
    const issueId = entry.issue.id;
    const assignment = assignmentOf(entry.item);
    const body = `${STALE_PREFIX}: optimization \`${entry.id}\` is ${assignment ? describeAssignment(assignment) : 'assigned'} and still unresolved. Review it with the coolhand-triage skill: check whether the work is real (an open pull request or work item), then take it over with \`coolhand claim-optimization ${entry.id}\`, finish it with \`coolhand complete-optimization ${entry.id}\`, or dismiss it with \`coolhand close-optimization ${entry.id} --reason-code <code>\`.`;
    try {
      await paperclipWrite(ctx, () => ctx.client.post(`/api/issues/${issueId}/comments`, { body }));
      ctx.summary.stale_reviews += 1;
    } catch (err) {
      if (!(err instanceof StopWork)) {
        throw err;
      }
      ctx.summary.warnings.push(`${STOP_WARNINGS[err.reason]} Remaining stale reminders wait.`);
      return;
    }
  }
}

async function sync(ctx: Context): Promise<void> {
  const pulled = (await readCoolhand(ctx, 'triage_optimizations', { limit: TRIAGE_LIMIT })) as { optimizations?: unknown; total_count?: unknown } | null;
  const items = asList<Optimization>(pulled?.optimizations).filter((o) => ID_PATTERN.test(str(o.id) ?? ''));
  ctx.summary.pulled = items.length;
  ctx.summary.total = typeof pulled?.total_count === 'number' ? pulled.total_count : items.length;
  if (ctx.summary.total > items.length) {
    ctx.summary.warnings.push(`Looked at the top ${items.length} of ${ctx.summary.total} proposed optimizations; the rest are not reconciled or opened this run.`);
  }

  try {
    const entries: Entry[] = [];
    for (const item of items) {
      ensureTime(ctx);
      const id = item.id as string;
      entries.push({ id, item, issue: await findIssue(ctx, id) });
    }
    for (const entry of entries) {
      ensureTime(ctx);
      try {
        await reconcile(ctx, entry);
      } catch (err) {
        // One optimization failing (say, resolved by someone a moment ago) must not stop the others.
        ctx.summary.warnings.push(`Could not reconcile optimization ${entry.id}: ${scrub(ctx, (err as Error).message)}`);
      }
    }
    await createWork(ctx, entries);
    await remindAboutStale(ctx, entries);
  } catch (err) {
    // Time ran out between steps: what was done stands, and the next heartbeat finds the rest by search.
    if (!(err instanceof StopWork)) {
      throw err;
    }
    ctx.summary.warnings.push(STOP_WARNINGS[err.reason]);
  }
}

function describe(s: Summary): string {
  const parts = [`Pulled ${s.pulled} of ${s.total} proposed optimizations.`];
  if (s.weekly_parent) {
    parts.push(`Opened weekly issue ${s.weekly_parent}.`);
  }
  if (s.triage_issue) {
    parts.push(`Asked the lead agent to triage ${s.triage_items} in ${s.triage_issue}.`);
  }
  if (s.implementation_issues.length > 0) {
    parts.push(`Opened ${s.implementation_issues.length} implementation ${s.implementation_issues.length === 1 ? 'issue' : 'issues'} (${s.implementation_issues.join(', ')}).`);
  }
  if (s.queued > 0) {
    parts.push(`${s.queued} assigned and waiting for the next heartbeat.`);
  }
  const reconciled = [s.claimed && `${s.claimed} linked to a PR`, s.completed && `${s.completed} completed`, s.dismissed && `${s.dismissed} dismissed`, s.stale_reviews && `${s.stale_reviews} stale ${s.stale_reviews === 1 ? 'review' : 'reviews'} requested`].filter(Boolean);
  if (reconciled.length > 0) {
    parts.push(`Reconciled: ${reconciled.join(', ')}.`);
  }
  for (const warning of s.warnings) {
    parts.push(`Warning: ${warning}`);
  }
  return parts.join(' ');
}

const failureComment = (ctx: Pick<Context, 'secrets'>, failure: unknown): string =>
  `Coolhand heartbeat failed: ${scrub(ctx, (failure as Error)?.message ?? String(failure)).slice(0, 1000)}`;

/** Closes the run issue so Paperclip does not run the command again. Never throws: it must not hide the real outcome. */
async function closeRunIssue(ctx: Context, failure: unknown): Promise<void> {
  try {
    if (ctx.runIssueId === undefined) {
      ctx.runIssueId = await findRunIssue(ctx);
    }
    if (!ctx.runIssueId || ctx.dryRun) {
      return;
    }
    const comment = failure ? failureComment(ctx, failure) : `Coolhand heartbeat finished. ${describe(ctx.summary)}`;
    await ctx.client.patch(`/api/issues/${ctx.runIssueId}`, { status: 'done', comment });
  } catch (err) {
    logger.warn(`Could not close the run issue: ${scrub(ctx, (err as Error).message)}`);
  }
}

/**
 * The saved settings or the environment are unusable, so there is no context, but a run that has its
 * token, id and server URL can still close its issue. Without them nothing can be done.
 */
async function closeRunIssueWithoutSettings(opts: PaperclipHeartbeatOptions, env: NodeJS.ProcessEnv, failure: unknown): Promise<void> {
  const token = env.PAPERCLIP_API_KEY;
  const runId = env.PAPERCLIP_RUN_ID;
  const baseUrl = env.PAPERCLIP_API_URL;
  if (!token || !runId || !baseUrl || opts.dryRun) {
    return;
  }
  const secrets = [token, env.COOLHAND_PRIVATE_KEY ?? ''];
  try {
    const client = new PaperclipClient({ baseUrl, token, runId });
    const issueId = str((await client.get<{ issueId?: string | null }>(`/api/heartbeat-runs/${runId}`))?.issueId);
    if (issueId) {
      await client.patch(`/api/issues/${issueId}`, { status: 'done', comment: failureComment({ secrets }, failure) });
    }
  } catch {
    // Nothing more can be done; the original failure is what gets reported.
  }
}

function print(ctx: Context, opts: PaperclipHeartbeatOptions): void {
  const text = stripAnsiEscapes(describe(ctx.summary));
  if (opts.json) {
    logger.json({
      ok: true,
      dry_run: ctx.dryRun,
      summary: ctx.summary,
      planned_calls: ctx.dryRun ? { paperclip: ctx.client.plannedCalls, coolhand: ctx.plannedCoolhandCalls } : undefined,
    });
    return;
  }
  if (ctx.dryRun) {
    logger.info('Dry run: nothing was changed. Planned calls:');
    for (const call of ctx.client.plannedCalls) {
      logger.info(`  Paperclip ${call.method} ${call.path}${call.body === undefined ? '' : ` ${JSON.stringify(call.body)}`}`);
    }
    for (const call of ctx.plannedCoolhandCalls) {
      logger.info(`  Coolhand ${call.tool} ${JSON.stringify(call.args)}`);
    }
  }
  logger.info(text);
}

export async function run(opts: PaperclipHeartbeatOptions, deps: HeartbeatDeps = {}): Promise<number> {
  const env = deps.env ?? process.env;
  let ctx: Context;
  try {
    ctx = await prepare(opts, env, deps.now?.() ?? new Date(), deps.budgetMs ?? RUN_BUDGET_MS);
  } catch (err) {
    await closeRunIssueWithoutSettings(opts, env, err);
    throw err;
  }
  let failure: unknown;
  try {
    await ctx.client.checkVersion();
    ctx.runIssueId = await findRunIssue(ctx);
    await sync(ctx);
  } catch (err) {
    failure = err;
  }
  await closeRunIssue(ctx, failure);

  if (failure === undefined) {
    print(ctx, opts);
    return ExitCode.OK;
  }
  if (failure instanceof CliError) {
    return reportError(new CliError(failure.code, scrub(ctx, failure.message), failure.exitCode), opts.json);
  }
  throw failure;
}
