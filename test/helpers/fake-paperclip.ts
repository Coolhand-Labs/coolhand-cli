import { createServer, IncomingMessage, Server, ServerResponse } from 'http';
import { AddressInfo } from 'net';
import { randomUUID } from 'crypto';

type Obj = Record<string, any>;

const LIST_DESCRIPTION_LIMIT = 1200;

export interface FakePaperclipOptions {
  version?: string;
  deploymentMode?: string;
  /** When set, every /api request except /api/health must carry `Authorization: Bearer <token>`. */
  requireToken?: string;
  /** Agents fail verification (lifecycleError) as when the command is not executable. Mutable through `behavior`. */
  failVerify?: boolean;
  /** Extra companies listed by GET /api/companies, so a caller has to choose. */
  extraCompanies?: number;
  /** Skills the import endpoint knows; anything else imports nothing and warns. */
  knownSkills?: string[];
  /** DELETE /api/agents/:id answers 500 once termination has completed, as Paperclip 2026.1023.0 does. */
  agentDeleteFails?: boolean;
  companyName?: string;
  /** Cross-issue writes (comments, patches on an issue other than the run's own) allowed per run before a 429. Default 20. */
  writeCap?: number;
  /** Deduplicated create replies leave out who made the issue and its project (the real reply shape is unprobed). */
  bareDedupReplies?: boolean;
}

export interface FakePaperclip {
  url: string;
  /** Flip while a test runs, e.g. `behavior.failVerify = false` after the user fixed the command. */
  behavior: { failVerify: boolean; badCommand?: string; /** Any GET whose URL contains this answers 500. */ failGetUrl?: string };
  companyId: string;
  leadId: string;
  state: {
    agents: Obj[];
    projects: Obj[];
    secrets: Array<Obj & { value: string }>;
    routines: Obj[];
    skills: Obj[];
    skillImports: number;
    skillSyncs: Obj[];
    issues: Obj[];
    comments: Obj[];
    workProducts: Obj[];
    /** run id -> the issue the run was fired for (null for an on-demand run) */
    runs: Record<string, { issueId: string | null }>;
  };
  /** Shifts the fake's clock (issue and comment timestamps, the 48h title guard) relative to the real one. */
  clock: { offsetMs: number };
  /** The bearer token a heartbeat run for this agent presents; the fake reads the acting agent from it. */
  agentToken(agentId: string): string;
  /** Registers a run (and its run issue, unless `withIssue` is false) and returns their ids. */
  startRun(agentId: string, options?: { withIssue?: boolean }): { runId: string; issueId: string | null };
  addIssue(fields: Obj): Obj;
  addComment(issueId: string, body: string, author?: { agentId?: string; userId?: string }): Obj;
  addWorkProduct(issueId: string, product: { url: string; status?: string; type?: string }): Obj;
  setIssueStatus(issueId: string, status: string): void;
  /** Every request received: method, path, JSON body and Authorization header. */
  calls: Array<{ method: string; path: string; body: any; authorization?: string }>;
  writes(): Array<{ method: string; path: string; body: any }>;
  close(): Promise<void>;
}

interface Caller {
  agentId?: string;
  runId?: string;
}

async function readJson(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : undefined;
}

/** A small in-memory stand-in for the Paperclip endpoints `paperclip install` uses. */
export async function startFakePaperclip(options: FakePaperclipOptions = {}): Promise<FakePaperclip> {
  const companyId = randomUUID();
  const leadId = randomUUID();
  const state: FakePaperclip['state'] = {
    agents: [
      { id: leadId, companyId, name: 'Eng Lead', status: 'idle', adapterType: 'claude_local', lifecycleState: 'ready', adapterConfig: {} },
    ],
    projects: [],
    secrets: [],
    routines: [],
    skills: [],
    skillImports: 0,
    skillSyncs: [],
    issues: [],
    comments: [],
    workProducts: [],
    runs: {},
  };
  let seq = 0;
  const writeCap = options.writeCap ?? 20;
  const crossIssueWrites = new Map<string, number>();
  const clock = { offsetMs: 0 };
  const nowMs = (): number => Date.now() + clock.offsetMs;
  const stamp = (): string => new Date(nowMs() + seq++).toISOString();
  const touch = (issue: Obj): void => {
    issue.updatedAt = stamp();
    issue.updatedSeq = seq++;
  };
  const addComment: FakePaperclip['addComment'] = (issueId, body, author = {}) => {
    const comment = { id: randomUUID(), issueId, body, authorAgentId: author.agentId ?? null, authorUserId: author.userId ?? null, createdAt: stamp() };
    state.comments.push(comment);
    const issue = state.issues.find((i) => i.id === issueId);
    if (issue) {
      touch(issue);
    }
    return comment;
  };
  const calls: FakePaperclip['calls'] = [];
  const behavior: FakePaperclip['behavior'] = { failVerify: options.failVerify === true };
  const isBad = (a: Obj): boolean => a.adapterType === 'process' && (behavior.failVerify || (behavior.badCommand !== undefined && a.adapterConfig?.command === behavior.badCommand));

  // Verification is asynchronous like Paperclip's: after a retry (or a config edit on a stuck agent) the agent
  // reads `verifying` once, then settles on the verdict for its current command.
  // As on Paperclip, a read shows every plain env value as a placeholder (a bare string counts as plain) and an update sends it back.
  const redactEnv = (config: Obj): Obj =>
    config?.env ? { ...config, env: Object.fromEntries(Object.entries(config.env as Obj).map(([k, v]) => [k, v?.type === 'secret_ref' ? v : { type: 'plain', value: '***REDACTED***' }])) } : config;
  const restoreEnv = (requested: Obj, existing: Obj): Obj =>
    requested?.env
      ? { ...requested, env: Object.fromEntries(Object.entries(requested.env as Obj).map(([k, v]) => [k, v?.type === 'plain' && v.value === '***REDACTED***' && existing?.env?.[k] !== undefined ? existing.env[k] : v])) }
      : requested;
  const agentView = (a: Obj): Obj => {
    if (a.reverify !== undefined) {
      if (a.reverify++ < 1) {
        return { ...a, adapterConfig: redactEnv(a.adapterConfig), lifecycleState: 'verifying', lifecycleError: null };
      }
      delete a.reverify;
      a.stuck = isBad(a);
    }
    if (a.status === 'terminated' && a.settle !== undefined) {
      // As on Paperclip, the `terminated` status shows before termination has fully completed.
      if (a.settle++ < 1) {
        return { ...a, lifecycleState: 'terminating', lifecycleError: null };
      }
      delete a.settle;
    }
    return { ...a, adapterConfig: redactEnv(a.adapterConfig), lifecycleState: a.status === 'terminated' ? 'terminated' : a.stuck ? 'verifying' : 'ready', lifecycleError: a.stuck ? 'The lifecycle step failed. Retry the operation.' : null };
  };
  const dedupReply = (issue: Obj, reason: string): Obj => {
    const reply: Obj = { ...issue, deduplicated: true, deduplicationReason: reason };
    if (options.bareDedupReplies) {
      delete reply.createdByAgentId;
      delete reply.projectId;
    }
    return reply;
  };
  const secretView = ({ value: _value, ...rest }: Obj): Obj => rest;
  const routineView = (r: Obj): Obj => ({ ...r, triggers: r.triggers.map((t: Obj) => ({ ...t })) });

  // Issues, comments, work products and runs: the slice of Paperclip `paperclip heartbeat` uses.
  function handleIssues(method: string, path: string, query: URLSearchParams, body: any, caller: Caller): [number, unknown] | undefined {
    let m: RegExpExecArray | null;
    const runIssueId = caller.runId ? state.runs[caller.runId]?.issueId ?? null : null;
    // Paperclip lets a run write its own issue freely and caps (and requires a run issue for) the rest.
    const crossIssueGuard = (issueId: string): [number, unknown] | undefined => {
      if (!caller.runId || issueId === runIssueId) {
        return undefined;
      }
      if (runIssueId === null) {
        return [403, { error: 'cross_issue_influence_run_context_required' }];
      }
      const used = (crossIssueWrites.get(caller.runId) ?? 0) + 1;
      crossIssueWrites.set(caller.runId, used);
      return used > writeCap ? [429, { error: 'Cross-issue write limit reached for this run' }] : undefined;
    };

    if (method === 'GET' && (m = /^\/api\/heartbeat-runs\/([^/]+)$/.exec(path))) {
      const run = state.runs[m[1]];
      return run ? [200, { id: m[1], issueId: run.issueId }] : [404, { error: 'Run not found' }];
    }
    if ((m = /^\/api\/companies\/[^/]+\/issues$/.exec(path))) {
      if (method === 'GET') {
        const q = query.get('q')?.toLowerCase();
        const statuses = query.get('status')?.split(',');
        let list = state.issues.filter((i) => {
          const text = [i.title, i.description, ...state.comments.filter((c) => c.issueId === i.id).map((c) => c.body)].join('\n').toLowerCase();
          return (!q || text.includes(q)) && (!query.has('parentId') || i.parentId === query.get('parentId')) && (!statuses || statuses.includes(i.status));
        });
        list = [...list].sort((a, b) => b.updatedSeq - a.updatedSeq);
        const offset = Number(query.get('offset') ?? 0);
        // As on the real server, a list (search included) cuts descriptions short; only GET /api/issues/:id returns them whole.
        return [200, list.slice(offset, offset + Number(query.get('limit') ?? 1000)).map((i) => ({ ...i, description: typeof i.description === 'string' ? i.description.slice(0, LIST_DESCRIPTION_LIMIT) : i.description }))];
      }
      if (method === 'POST') {
        const assignee = state.agents.find((a) => a.id === body.assigneeAgentId);
        if (assignee?.status === 'paused') {
          return [409, { error: 'Cannot assign work to a paused agent' }];
        }
        const replay = body.idempotencyKey ? state.issues.find((i) => i.idempotencyKey === body.idempotencyKey) : undefined;
        if (replay) {
          return [200, dedupReply(replay, 'idempotency_key')];
        }
        // With a run issue and no parentId at all, Paperclip parents the new issue to the run issue; an explicit null does not.
        const parentId = 'parentId' in body ? body.parentId : runIssueId;
        const normalized = String(body.title).trim().toLowerCase();
        const sameTitle = body.allowDuplicate ? undefined : state.issues.find((i) => i.parentId === parentId && i.title.trim().toLowerCase() === normalized && !['done', 'cancelled'].includes(i.status) && nowMs() - Date.parse(i.createdAt) < 48 * 3600 * 1000);
        if (sameTitle) {
          return [200, dedupReply(sameTitle, 'recent_open_title')];
        }
        const issue: Obj = {
          id: randomUUID(),
          identifier: `ACM-${state.issues.length + 1}`,
          status: 'todo',
          createdByAgentId: caller.agentId ?? null,
          description: null,
          ...body,
          parentId,
          createdAt: stamp(),
        };
        delete issue.allowDuplicate;
        touch(issue);
        state.issues.push(issue);
        return [201, issue];
      }
    }
    if ((m = /^\/api\/issues\/([^/]+)(?:\/(comments|work-products))?$/.exec(path))) {
      const issue = state.issues.find((i) => i.id === m![1]);
      if (!issue) {
        return [404, { error: 'Issue not found' }];
      }
      if (m[2] === 'work-products' && method === 'GET') {
        return [200, state.workProducts.filter((w) => w.issueId === issue.id)];
      }
      if (m[2] === 'comments' && method === 'GET') {
        return [200, state.comments.filter((c) => c.issueId === issue.id).reverse()];
      }
      if (method === 'GET' && !m[2]) {
        return [200, issue];
      }
      const blocked = crossIssueGuard(issue.id);
      if (blocked) {
        return blocked;
      }
      if (m[2] === 'comments' && method === 'POST') {
        return [201, addComment(issue.id, body.body, { agentId: caller.agentId })];
      }
      if (!m[2] && method === 'PATCH') {
        const { comment, ...changes } = body;
        Object.assign(issue, changes);
        touch(issue);
        if (comment) {
          addComment(issue.id, comment, { agentId: caller.agentId });
        }
        return [200, issue];
      }
    }
    return undefined;
  }

  async function handle(method: string, path: string, body: any, query: URLSearchParams, caller: Caller): Promise<[number, unknown]> {
    let m: RegExpExecArray | null;
    const issueResponse = handleIssues(method, path, query, body, caller);
    if (issueResponse) {
      return issueResponse;
    }
    if (method === 'GET' && path === '/api/health') {
      return [200, { status: 'ok', version: options.version ?? '2026.1023.0', deploymentMode: options.deploymentMode ?? 'local_trusted' }];
    }
    if (method === 'GET' && path === '/api/companies') {
      const others = Array.from({ length: options.extraCompanies ?? 0 }, (_, i) => ({ id: randomUUID(), name: `Other ${i}`, status: 'active' }));
      return [200, [{ id: companyId, name: options.companyName ?? 'Acme', status: 'active' }, ...others]];
    }
    if ((m = /^\/api\/companies\/[^/]+\/(agents|projects|secrets|routines|skills)$/.exec(path))) {
      const kind = m[1] as 'agents' | 'projects' | 'secrets' | 'routines' | 'skills';
      if (method === 'GET') {
        const list = state[kind] as Obj[];
        return [200, list.map((i) => (kind === 'secrets' ? secretView(i) : kind === 'agents' ? agentView(i) : kind === 'routines' ? routineView(i) : i))];
      }
      if (kind === 'agents') {
        const agent = { id: randomUUID(), companyId, status: 'idle', lifecycleState: 'ready', ...body };
        agent.stuck = isBad(agent);
        state.agents.push(agent);
        return [201, agentView(agent)];
      }
      if (kind === 'secrets') {
        const secret = { id: randomUUID(), status: 'active', ...body };
        state.secrets.push(secret);
        return [201, secretView(secret)];
      }
      if (kind === 'routines') {
        const routine = { id: randomUUID(), status: 'active', triggers: [], ...body };
        state.routines.push(routine);
        return [201, routineView(routine)];
      }
      if (kind === 'projects') {
        const project = { id: randomUUID(), archivedAt: null, ...body };
        state.projects.push(project);
        return [201, project];
      }
    }
    if (method === 'POST' && /^\/api\/companies\/[^/]+\/skills\/import$/.test(path)) {
      const name = String(body.source).split('/').pop() as string;
      if (!(options.knownSkills ?? []).includes(name)) {
        return [201, { imported: [], warnings: [`${name}: Remote-fetch or dynamic execution pattern is not allowed`] }];
      }
      state.skillImports += 1;
      const skill = { id: randomUUID(), key: `coolhand-labs/skills/${name}`, sourceRef: 'a'.repeat(40) };
      state.skills.push(skill);
      return [201, { imported: [skill], warnings: [] }];
    }
    if (method === 'POST' && /^\/api\/companies\/[^/]+\/adapters\/process\/test-environment$/.test(path)) {
      return behavior.failVerify || (behavior.badCommand !== undefined && body?.adapterConfig?.command === behavior.badCommand)
        ? [200, { status: 'fail', checks: [{ level: 'error', message: 'Command is not executable: "/x"' }] }]
        : [200, { status: 'pass', checks: [] }];
    }
    if ((m = /^\/api\/agents\/([^/]+)(?:\/(terminate|skills\/sync|lifecycle\/retry))?$/.exec(path))) {
      const agent = state.agents.find((a) => a.id === m![1]);
      if (!agent) {
        return [404, { error: 'Agent not found' }];
      }
      if (m[2] === 'skills/sync') {
        state.skillSyncs.push({ agentId: agent.id, ...body });
        return [200, { warnings: [] }];
      }
      if (m[2] === 'lifecycle/retry') {
        agent.reverify = 0;
        agent.stuck = false;
        return [200, { ...agent, lifecycleState: 'verifying', lifecycleError: null }];
      }
      if (m[2] === 'terminate') {
        agent.status = 'terminated';
        agent.settle = 0;
        return [200, { ...agent, lifecycleState: 'terminating' }];
      }
      if (method === 'GET') {
        return [200, agentView(agent)];
      }
      if (method === 'PATCH') {
        const changes = { ...body };
        delete changes.replaceAdapterConfig;
        if (changes.adapterConfig) {
          // Unless replaced, the update merges adapterConfig key by key (so a new `env` replaces the old one whole).
          const restored = restoreEnv(changes.adapterConfig, agent.adapterConfig);
          changes.adapterConfig = body.replaceAdapterConfig ? restored : { ...agent.adapterConfig, ...restored };
        }
        Object.assign(agent, changes);
        // Assumption, confirmed by hand against Paperclip 2026.1023.0: editing a stuck agent restarts its verification.
        if (agent.stuck) {
          agent.reverify = 0;
          agent.stuck = false;
        }
        return [200, { ...agent, adapterConfig: redactEnv(agent.adapterConfig), lifecycleError: null }];
      }
      if (method === 'DELETE') {
        if (agent.settle !== undefined) {
          return [409, { error: 'Complete termination before deleting the agent' }];
        }
        if (options.agentDeleteFails) {
          return [500, { error: 'Internal server error' }];
        }
        state.agents.splice(state.agents.indexOf(agent), 1);
        return [200, { ok: true }];
      }
    }
    if ((m = /^\/api\/secrets\/([^/]+)(\/rotate)?$/.exec(path))) {
      const secret = state.secrets.find((s) => s.id === m![1]);
      if (!secret) {
        return [404, { error: 'Secret not found' }];
      }
      if (m[2]) {
        secret.value = body.value;
        return [200, secretView(secret)];
      }
      if (method === 'PATCH') {
        Object.assign(secret, body);
        return [200, secretView(secret)];
      }
      state.secrets.splice(state.secrets.indexOf(secret), 1);
      return [200, { ok: true }];
    }
    if ((m = /^\/api\/routines\/([^/]+)(\/triggers)?$/.exec(path))) {
      const routine = state.routines.find((r) => r.id === m![1]);
      if (!routine) {
        return [404, { error: 'Routine not found' }];
      }
      if (m[2]) {
        const trigger: Obj = { id: randomUUID(), archived: false, ...body };
        routine.triggers.push(trigger);
        const secretMaterial = body.kind === 'webhook' ? { webhookUrl: `http://paperclip.test/hook/${trigger.id}`, webhookSecret: `whsec-${'f'.repeat(48)}` } : null;
        return [201, { trigger, secretMaterial }];
      }
      if (method === 'GET') {
        return [200, routineView(routine)];
      }
      if (method === 'PATCH') {
        Object.assign(routine, body);
        return [200, routineView(routine)];
      }
    }
    if (method === 'DELETE' && (m = /^\/api\/routine-triggers\/([^/]+)$/.exec(path))) {
      for (const r of state.routines) {
        r.triggers = r.triggers.filter((t: Obj) => t.id !== m![1]);
      }
      return [204, undefined];
    }
    return [404, { error: `No fake route for ${method} ${path}` }];
  }

  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const path = url.pathname;
      const body = await readJson(req);
      const authorization = req.headers.authorization;
      const agentToken = /^Bearer agent-jwt:(.+)$/.exec(authorization ?? '');
      const caller: Caller = { agentId: agentToken?.[1], runId: req.headers['x-paperclip-run-id'] as string | undefined };
      calls.push({ method: req.method ?? 'GET', path, body, authorization });
      let status: number;
      let payload: unknown;
      if (req.method === 'GET' && behavior.failGetUrl && (req.url ?? '').includes(behavior.failGetUrl)) {
        [status, payload] = [500, { error: 'Internal server error' }];
      } else if (options.requireToken && path !== '/api/health' && authorization !== `Bearer ${options.requireToken}`) {
        [status, payload] = [403, { error: 'Board access required' }];
      } else {
        [status, payload] = await handle(req.method ?? 'GET', path, body, url.searchParams, caller);
      }
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json');
      res.end(payload === undefined ? '' : JSON.stringify(payload));
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    behavior,
    companyId,
    leadId,
    state,
    clock,
    agentToken: (agentId) => `agent-jwt:${agentId}`,
    startRun: (agentId, runOptions = {}) => {
      const runId = randomUUID();
      let issueId: string | null = null;
      if (runOptions.withIssue !== false) {
        const issue: Obj = { id: randomUUID(), identifier: `ACM-${state.issues.length + 1}`, title: 'Coolhand optimization sync', description: null, status: 'in_progress', parentId: null, assigneeAgentId: agentId, createdAt: stamp() };
        touch(issue);
        state.issues.push(issue);
        issueId = issue.id;
      }
      state.runs[runId] = { issueId };
      return { runId, issueId };
    },
    addIssue: (fields) => {
      const issue: Obj = { id: randomUUID(), identifier: `ACM-${state.issues.length + 1}`, status: 'todo', description: null, parentId: null, createdAt: stamp(), ...fields };
      touch(issue);
      state.issues.push(issue);
      return issue;
    },
    addComment,
    addWorkProduct: (issueId, product) => {
      const work = { id: randomUUID(), issueId, type: product.type ?? 'pull_request', provider: 'github', title: 'PR', url: product.url, status: product.status ?? 'active' };
      state.workProducts.push(work);
      return work;
    },
    setIssueStatus: (issueId, status) => {
      const issue = state.issues.find((i) => i.id === issueId);
      if (issue) {
        issue.status = status;
        // As on the real server: the closing time is its own field, and later comments move only updatedAt.
        if (status === 'done') {
          issue.completedAt = stamp();
        } else if (status === 'cancelled') {
          issue.cancelledAt = stamp();
        }
        touch(issue);
      }
    },
    calls,
    writes: () => calls.filter((c) => c.method !== 'GET' && !c.path.endsWith('/test-environment')),
    close: () => new Promise<void>((resolve) => { server.close(() => resolve()); }),
  };
}
