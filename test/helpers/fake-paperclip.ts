import { createServer, IncomingMessage, Server, ServerResponse } from 'http';
import { AddressInfo } from 'net';
import { randomUUID } from 'crypto';

type Obj = Record<string, any>;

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
  /** DELETE /api/agents/:id answers 500, as when issues still reference the agent. */
  agentDeleteFails?: boolean;
  companyName?: string;
}

export interface FakePaperclip {
  url: string;
  /** Flip while a test runs, e.g. `behavior.failVerify = false` after the user fixed the command. */
  behavior: { failVerify: boolean; badCommand?: string };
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
  };
  /** Every request received: method, path, JSON body and Authorization header. */
  calls: Array<{ method: string; path: string; body: any; authorization?: string }>;
  writes(): Array<{ method: string; path: string; body: any }>;
  close(): Promise<void>;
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
  };
  const calls: FakePaperclip['calls'] = [];
  const behavior: FakePaperclip['behavior'] = { failVerify: options.failVerify === true };
  const isBad = (a: Obj): boolean => a.adapterType === 'process' && (behavior.failVerify || (behavior.badCommand !== undefined && a.adapterConfig?.command === behavior.badCommand));

  // Verification is asynchronous like Paperclip's: after a retry (or a config edit on a stuck agent) the agent
  // reads `verifying` once, then settles on the verdict for its current command.
  const agentView = (a: Obj): Obj => {
    if (a.reverify !== undefined) {
      if (a.reverify++ < 1) {
        return { ...a, lifecycleState: 'verifying', lifecycleError: null };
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
    return { ...a, lifecycleState: a.status === 'terminated' ? 'terminated' : a.stuck ? 'verifying' : 'ready', lifecycleError: a.stuck ? 'The lifecycle step failed. Retry the operation.' : null };
  };
  const secretView = ({ value: _value, ...rest }: Obj): Obj => rest;
  const routineView = (r: Obj): Obj => ({ ...r, triggers: r.triggers.map((t: Obj) => ({ ...t })) });

  async function handle(method: string, path: string, body: any): Promise<[number, unknown]> {
    let m: RegExpExecArray | null;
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
        Object.assign(agent, changes);
        // Assumption, confirmed by hand against Paperclip 2026.1023.0: editing a stuck agent restarts its verification.
        if (agent.stuck) {
          agent.reverify = 0;
          agent.stuck = false;
        }
        return [200, { ...agent, lifecycleError: null }];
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
      const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
      const body = await readJson(req);
      const authorization = req.headers.authorization;
      calls.push({ method: req.method ?? 'GET', path, body, authorization });
      let status: number;
      let payload: unknown;
      if (options.requireToken && path !== '/api/health' && authorization !== `Bearer ${options.requireToken}`) {
        [status, payload] = [403, { error: 'Board access required' }];
      } else {
        [status, payload] = await handle(req.method ?? 'GET', path, body);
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
    calls,
    writes: () => calls.filter((c) => c.method !== 'GET' && !c.path.endsWith('/test-environment')),
    close: () => new Promise<void>((resolve) => { server.close(() => resolve()); }),
  };
}
