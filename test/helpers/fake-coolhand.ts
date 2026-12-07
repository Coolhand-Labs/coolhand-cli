import { createServer, IncomingMessage, Server, ServerResponse } from 'http';
import { AddressInfo } from 'net';

type Obj = Record<string, any>;

export interface FakeOptimization {
  id: string;
  title: string;
  impact?: string;
  complexity?: string;
  status?: string;
  /** Days since it was assigned; leave out for an unassigned optimization. */
  assignedDaysAgo?: number;
  workItemUrl?: string;
  /** Set to false to model an optimization with no brief (it was resolved meanwhile). */
  brief?: boolean;
  /** Replaces the generated brief. */
  instructions?: string;
  /** Sent as `completion_source`, `completed_at` and `dismissed_at`; left out of the reply when not set, as the server leaves them out. */
  completionSource?: string;
  completedAt?: string;
  dismissedAt?: string;
}

export interface FakeCoolhand {
  url: string;
  /** The private key the server accepts; any other X-API-Key gets a 401. */
  key: string;
  optimizations: Map<string, Obj>;
  /** Every tool call received (reads and writes), in order. */
  calls: Array<{ tool: string; args: Obj; apiKey: string | undefined }>;
  writes(): Array<{ tool: string; args: Obj }>;
  /** Makes a tool fail with this error until cleared; the key is `tool` or `tool:<optimization id>`. */
  failTool: Map<string, string>;
  /** Shifts the fake's clock (assignment times) relative to the real one. */
  clock: { offsetMs: number };
  add(opt: FakeOptimization): Obj;
  close(): Promise<void>;
}

const STALE_AFTER_DAYS = 7;

/** A small in-memory stand-in for the Coolhand MCP tools the heartbeat calls (JSON-RPC over POST /mcp). */
export async function startFakeCoolhand(key: string): Promise<FakeCoolhand> {
  const optimizations = new Map<string, Obj>();
  const calls: FakeCoolhand['calls'] = [];
  const failTool = new Map<string, string>();
  const clock = { offsetMs: 0 };

  const view = (o: Obj, withBrief: boolean): Obj => {
    const out: Obj = { id: o.id, title: o.title, status: o.status, impact: o.impact, complexity: o.complexity };
    if (o.assignedAt !== undefined && o.status === 'proposed') {
      const daysAgo = Math.max(0, Math.floor((Date.now() + clock.offsetMs - o.assignedAt) / 86_400_000));
      out.assignment = {
        assigned_to: { name: 'Lead Agent', type: 'user' },
        assigned_at: new Date(o.assignedAt).toISOString(),
        days_ago: daysAgo,
        stale: daysAgo >= STALE_AFTER_DAYS,
        ...(o.workItemUrl ? { work_item_url: o.workItemUrl } : {}),
      };
    }
    if (o.completionSource !== undefined) {
      out.completion_source = o.completionSource;
    }
    if (o.completedAt !== undefined) {
      out.completed_at = o.completedAt;
    }
    if (o.dismissedAt !== undefined) {
      out.dismissed_at = o.dismissedAt;
    }
    if (withBrief && o.brief !== false && o.status === 'proposed') {
      out.agent_instructions = o.instructions ?? `## Goal\n${o.title}\n\nOpen a pull request.\n\nCoolhand-Optimization: ${o.id}`;
    }
    return out;
  };
  const rank = (v: unknown, order: string[]): number => (order.indexOf(String(v)) === -1 ? order.length : order.indexOf(String(v)));

  function call(tool: string, args: Obj): Obj {
    const failure = failTool.get(tool) ?? failTool.get(`${tool}:${String(args.id)}`);
    if (failure) {
      return { error: failure };
    }
    const target = typeof args.id === 'string' ? optimizations.get(args.id) : undefined;
    switch (tool) {
      case 'triage_optimizations': {
        const proposed = [...optimizations.values()].filter((o) => o.status === 'proposed');
        proposed.sort(
          (a, b) =>
            rank(a.impact, ['high_impact', 'medium_impact', 'low_impact']) - rank(b.impact, ['high_impact', 'medium_impact', 'low_impact']) ||
            rank(a.complexity, ['low_complexity', 'medium_complexity', 'high_complexity']) - rank(b.complexity, ['low_complexity', 'medium_complexity', 'high_complexity'])
        );
        const page = proposed.slice(0, Number(args.limit ?? 10));
        return { optimizations: page.map((o) => view(o, true)), total_count: proposed.length, returned: page.length };
      }
      case 'search_optimizations':
        // Same envelope as the real tool: the rows sit under `optimizations`, beside `pagination` and `filters_applied`.
        return {
          optimizations: [...optimizations.values()].filter((o) => args.status === undefined || o.status === args.status).map((o) => view(o, false)),
          pagination: { current_page: 1, per_page: 25, total_count: optimizations.size, total_pages: 1, has_next_page: false, has_prev_page: false },
          filters_applied: {}
        };
      case 'get_optimization':
        return target ? { optimization: view(target, true) } : { error: 'Optimization not found' };
      case 'claim_optimization':
        if (!target || target.status !== 'proposed') {
          return { error: 'Optimization is not open for work' };
        }
        target.assignedAt = Date.now() + clock.offsetMs;
        if (args.work_item_url) {
          target.workItemUrl = args.work_item_url;
        }
        return { success: true, optimization: view(target, false) };
      case 'complete_optimization':
        if (!target || target.status !== 'proposed') {
          return { error: 'Optimization is not open for work' };
        }
        Object.assign(target, { status: 'completed', completion_note: args.note, pr_url: args.pr_url });
        return { success: true, optimization: view(target, false) };
      case 'close_optimization':
        if (!target || target.status !== 'proposed') {
          return { error: 'Optimization is not open for work' };
        }
        Object.assign(target, { status: 'dismissed', reason_code: args.reason_code, explanation: args.explanation });
        return { success: true, optimization: view(target, false) };
      default:
        return { error: `Unknown tool ${tool}` };
    }
  }

  async function readJson(req: IncomingMessage): Promise<Obj> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(chunk as Buffer);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Obj;
  }

  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const body = await readJson(req);
      const apiKey = req.headers['x-api-key'] as string | undefined;
      const { name, arguments: args } = body.params as { name: string; arguments: Obj };
      calls.push({ tool: name, args, apiKey });
      res.setHeader('Content-Type', 'application/json');
      if (apiKey !== key) {
        res.statusCode = 401;
        res.end(JSON.stringify({ error: 'Unauthorized' }));
        return;
      }
      res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: call(name, args) }));
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    key,
    optimizations,
    calls,
    writes: () =>
      calls
        .filter((c) => ['claim_optimization', 'complete_optimization', 'close_optimization'].includes(c.tool))
        .map(({ tool, args }) => ({ tool, args })),
    failTool,
    clock,
    add: (opt) => {
      // The assignment time is fixed when it is made (as the real server's is), so it does not move with the clock.
      const stored: Obj = { status: 'proposed', ...opt };
      if (opt.assignedDaysAgo !== undefined) {
        // A minute of margin, so a clock that steps back a little between this and the read (a loaded or slewed CI runner) cannot turn '9 days ago' into 8.
        stored.assignedAt = Date.now() + clock.offsetMs - opt.assignedDaysAgo * 86_400_000 - 60_000;
      }
      optimizations.set(opt.id, stored);
      return stored;
    },
    close: () => new Promise<void>((resolve) => { server.close(() => resolve()); }),
  };
}
