import { randomUUID } from 'crypto';
import { run, withOwnMarker } from '../../src/commands/paperclip-heartbeat.js';
import { upsertClient } from '../../src/config.js';
import { logger } from '../../src/logger.js';
import { deletePaperclipConfig, loadPaperclipConfig, savePaperclipConfig } from '../../src/paperclip/config.js';
import type { PaperclipHeartbeatOptions } from '../../src/types.js';
import { startFakeCoolhand, FakeCoolhand, FakeOptimization } from '../helpers/fake-coolhand.js';
import { startFakePaperclip, FakePaperclip, FakePaperclipOptions } from '../helpers/fake-paperclip.js';
import { createTmpHome, TmpHome } from '../helpers/tmp-home.js';

// Some cases make hundreds of requests to the fakes; leave room for a loaded machine.
jest.setTimeout(30_000);

const COOLHAND_KEY = 'test-coolhand-private-key-0123456789abcdef0123456789abcdef';
const NOW = new Date(2026, 11, 2, 12, 0, 0); // Wednesday; its week starts Monday 2026-11-30
const WEEK = '2026-11-30';
const PARENT_TITLE = `Coolhand optimizations — week of ${WEEK}`;
const HIGH_LOW: FakeOptimization = { id: 'aaa111', title: 'Cache the system prompt', impact: 'high_impact', complexity: 'low_complexity' };
const HIGH_MEDIUM: FakeOptimization = { id: 'bbb222', title: 'Shorten the retrieval context', impact: 'high_impact', complexity: 'medium_complexity' };
const MEDIUM_LOW: FakeOptimization = { id: 'ccc333', title: 'Drop a duplicate tool call', impact: 'medium_impact', complexity: 'low_complexity' };
const LOW_LOW: FakeOptimization = { id: 'ddd444', title: 'Trim a verbose preamble', impact: 'low_impact', complexity: 'low_complexity' };

describe('paperclip heartbeat', () => {
  let home: TmpHome;
  let fake: FakePaperclip;
  let coolhand: FakeCoolhand;
  let agentId: string;
  let output: string[];

  async function start(options: FakePaperclipOptions = {}): Promise<void> {
    fake = await startFakePaperclip(options);
    await savePaperclipConfig({
      version: 1,
      paperclip_url: fake.url,
      company_id: fake.companyId,
      project_id: 'project-1',
      lead_agent_id: fake.leadId,
      agent_id: agentId,
      routine_id: 'routine-1',
      secret_key: 'coolhand_private_key',
      coolhand_base_url: coolhand.url,
      daily_cap: 3,
      parent_issue_cadence: 'weekly',
      cli_version: '0.0.0',
      paperclip_version: '2026.1023.0',
      installed_at: '2026-12-01T00:00:00Z',
    });
  }

  function envFor(runId: string, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
    return {
      PAPERCLIP_API_URL: fake.url,
      PAPERCLIP_API_KEY: fake.agentToken(agentId),
      PAPERCLIP_COMPANY_ID: fake.companyId,
      PAPERCLIP_AGENT_ID: agentId,
      PAPERCLIP_RUN_ID: runId,
      COOLHAND_PRIVATE_KEY: COOLHAND_KEY,
      ...extra,
    };
  }

  /** One routine fire: registers a run (with its issue unless told otherwise) and runs the heartbeat in it. */
  async function heartbeat(
    options: { withIssue?: boolean; now?: Date; env?: NodeJS.ProcessEnv; opts?: PaperclipHeartbeatOptions; budgetMs?: number } = {}
  ): Promise<{ code: number; runIssueId: string | null }> {
    // The fake's clock follows the heartbeat's, so "created in the last 24 hours" is deterministic.
    const now = options.now ?? NOW;
    fake.clock.offsetMs = now.getTime() - Date.now();
    coolhand.clock.offsetMs = fake.clock.offsetMs;
    const { runId, issueId } = fake.startRun(agentId, { withIssue: options.withIssue });
    const code = await run(options.opts ?? {}, { env: envFor(runId, options.env), now: () => now, budgetMs: options.budgetMs });
    return { code, runIssueId: issueId };
  }

  const issueById = (id: string | null): Record<string, any> => fake.state.issues.find((i) => i.id === id) as Record<string, any>;
  /** Issues other than the run issues of the heartbeats themselves. */
  const work = (): Array<Record<string, any>> => fake.state.issues.filter((i) => i.title !== 'Coolhand optimization sync');
  const parentIssue = (): Record<string, any> | undefined => work().find((i) => i.title === PARENT_TITLE);
  const triageIssues = (): Array<Record<string, any>> => work().filter((i) => i.title.startsWith('Triage Coolhand optimizations'));
  const implementationIssues = (): Array<Record<string, any>> => work().filter((i) => i.title.startsWith('Coolhand optimization '));
  const commentsOn = (issueId: string): string[] => fake.state.comments.filter((c) => c.issueId === issueId).map((c) => c.body);
  const printed = (): string => output.join('\n');

  /** An issue as an implementing agent would have it: the brief with the marker line. */
  function seedIssue(optimizationId: string, status = 'in_progress', extra: Record<string, unknown> = {}): Record<string, any> {
    return fake.addIssue({ title: `Coolhand optimization ${optimizationId}: seeded`, description: `Brief\n\nCoolhand-Optimization: ${optimizationId}`, status, assigneeAgentId: fake.leadId, createdByAgentId: agentId, projectId: 'project-1', ...extra });
  }

  beforeEach(async () => {
    home = await createTmpHome();
    agentId = randomUUID();
    coolhand = await startFakeCoolhand(COOLHAND_KEY);
    output = [];
    // Both fakes start on the heartbeat's clock, so assignment and issue times compare as they would in real life.
    coolhand.clock.offsetMs = NOW.getTime() - Date.now();
    jest.spyOn(logger, 'info').mockImplementation((m) => { output.push(m); });
    jest.spyOn(logger, 'warn').mockImplementation((m) => { output.push(m); });
    jest.spyOn(logger, 'json').mockImplementation((p) => { output.push(JSON.stringify(p)); });
    await start();
    fake.clock.offsetMs = coolhand.clock.offsetMs;
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await fake.close();
    await coolhand.close();
    await home.cleanup();
  });

  describe('closing the run issue', () => {
    test('closes it with a summary when there is nothing to do, and writes nothing else', async () => {
      const { code, runIssueId } = await heartbeat();
      expect(code).toBe(0);
      expect(issueById(runIssueId)).toMatchObject({ status: 'done' });
      expect(commentsOn(runIssueId as string)[0]).toContain('Coolhand heartbeat finished. Pulled 0 of 0');
      expect(fake.writes().map((w) => `${w.method} ${w.path}`)).toEqual([`PATCH /api/issues/${runIssueId}`]);
      expect(printed()).toContain('Pulled 0 of 0');
    });

    test('closes it with the failure when Coolhand cannot be reached, and prints no key', async () => {
      const wrongKey = 'wrong-private-key-0123456789abcdef0123456789abcdef0123456789';
      const { code, runIssueId } = await heartbeat({ env: { COOLHAND_PRIVATE_KEY: wrongKey } });
      expect(code).toBe(1);
      expect(issueById(runIssueId)).toMatchObject({ status: 'done' });
      expect(commentsOn(runIssueId as string)[0]).toContain('Coolhand heartbeat failed');
      // The key came from Paperclip, so the hint points at the Paperclip secret and not at a stored login.
      expect(commentsOn(runIssueId as string)[0]).toContain('Paperclip secret bound to the Coolhand agent as COOLHAND_PRIVATE_KEY');
      expect(commentsOn(runIssueId as string)[0]).not.toContain('stored private key');
      expect(work()).toEqual([]);
      const everything = [printed(), ...fake.state.comments.map((c) => c.body)].join('\n');
      expect(everything).not.toContain(wrongKey);
      expect(everything).not.toContain(fake.agentToken(agentId));
    });

    test('stops on an untested Paperclip version, still closing the run issue', async () => {
      await fake.close();
      await start({ version: '2099.0101.0' });
      const { code, runIssueId } = await heartbeat();
      expect(code).toBe(1);
      expect(printed()).toContain('PAPERCLIP_UNSUPPORTED_VERSION');
      expect(issueById(runIssueId)).toMatchObject({ status: 'done' });
      expect(commentsOn(runIssueId as string)[0]).toContain('outside the range');
      expect(coolhand.calls).toEqual([]);
    });

    test('--allow-untested-version continues on an untested version', async () => {
      await fake.close();
      await start({ version: '2099.0101.0' });
      expect((await heartbeat({ opts: { allowUntestedVersion: true } })).code).toBe(0);
    });

    test('closes the run issue even when no work was possible because the lead agent is paused', async () => {
      fake.state.agents.find((a) => a.id === fake.leadId)!.status = 'paused';
      coolhand.add(HIGH_LOW);
      const { code, runIssueId } = await heartbeat();
      expect(code).toBe(0);
      expect(work()).toEqual([]);
      expect(commentsOn(runIssueId as string)[0]).toContain('The lead agent is paused');
    });
  });

  describe('closing the run issue (more)', () => {
    test('closes the run issue and stops starting work when the time budget runs out', async () => {
      coolhand.add(HIGH_LOW);
      const { code, runIssueId } = await heartbeat({ budgetMs: -1 });
      expect(code).toBe(0);
      expect(work()).toEqual([]);
      expect(issueById(runIssueId)).toMatchObject({ status: 'done' });
      expect(commentsOn(runIssueId as string)[0].match(/Ran out of time/g)).toHaveLength(1);
    });

    test('closes the run issue when the saved settings are unusable but the run has its token and id', async () => {
      await deletePaperclipConfig();
      const { runId, issueId } = fake.startRun(agentId);
      await expect(run({}, { env: envFor(runId) })).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
      expect(issueById(issueId)).toMatchObject({ status: 'done' });
      expect(commentsOn(issueId as string)[0]).toContain('Coolhand heartbeat failed: No Paperclip settings found');
    });
  });

  describe('settings and environment', () => {
    test('needs the saved install settings', async () => {
      await home.cleanup();
      home = await createTmpHome();
      await expect(run({}, { env: envFor('r') })).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    });

    test('warns when the run is another agent than the one the install created', async () => {
      const { runIssueId } = await heartbeat({ env: { PAPERCLIP_AGENT_ID: randomUUID() } });
      expect(commentsOn(runIssueId as string)[0]).toContain('but the install created agent');
    });

    test('needs the Paperclip run environment', async () => {
      await expect(run({}, { env: { ...envFor('r'), PAPERCLIP_RUN_ID: '' } })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
      await expect(run({}, { env: { ...envFor('r'), PAPERCLIP_API_KEY: '' } })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    });

    test('refuses a run from another company', async () => {
      await expect(run({}, { env: envFor('r', { PAPERCLIP_COMPANY_ID: randomUUID() }) })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    });

    test('uses COOLHAND_PRIVATE_KEY even when a stored client exists, and the stored client when it is not set', async () => {
      await upsertClient({ client_id: 'c1', client_name: 'C One', private_key: 'stored-other-private-key', base_url: 'https://other.example.com', saved_at: new Date().toISOString() });
      expect((await heartbeat()).code).toBe(0);
      expect(coolhand.calls.length).toBeGreaterThan(0);
      expect(coolhand.calls.every((c) => c.apiKey === COOLHAND_KEY)).toBe(true);

      // With no key in the environment the stored client is used (here it points at the fake with the right key).
      await upsertClient({ client_id: 'c1', client_name: 'C One', private_key: COOLHAND_KEY, base_url: coolhand.url, saved_at: new Date().toISOString() });
      coolhand.calls.length = 0;
      expect((await heartbeat({ env: { COOLHAND_PRIVATE_KEY: undefined } })).code).toBe(0);
      expect(coolhand.calls.length).toBeGreaterThan(0);
    });
  });

  describe('weekly parent and triage issue', () => {
    test('creates a top-level weekly parent for the lead agent with a triage sub-issue listing the new items', async () => {
      coolhand.add(HIGH_LOW);
      coolhand.add({ ...MEDIUM_LOW, assignedDaysAgo: 9 });
      const { code, runIssueId } = await heartbeat();
      expect(code).toBe(0);

      const parent = parentIssue()!;
      // An explicit null keeps it from becoming a child of the run issue, which Paperclip would otherwise do.
      expect(parent).toMatchObject({ parentId: null, assigneeAgentId: fake.leadId, projectId: 'project-1', idempotencyKey: `coolhand-weekly:${WEEK}` });
      expect(parent.parentId).not.toBe(runIssueId);

      const [triage] = triageIssues();
      expect(triage).toMatchObject({ parentId: parent.id, assigneeAgentId: fake.leadId, title: `Triage Coolhand optimizations — week of ${WEEK}` });
      expect(triage.description).toContain('`aaa111` Cache the system prompt (high_impact, low_complexity): unassigned');
      expect(triage.description).toMatch(/`ccc333` .*assigned to Lead Agent 9 days ago \[STALE\]/);
      expect(triage.description).toContain('coolhand claim-optimization <id>');
      expect(triage.description).toContain('--reason-code <code>');
      expect(triage.description).toContain('Items marked STALE');
      expect(triage.description).toContain('need a credential for that client: `COOLHAND_PRIVATE_KEY` in your environment (the install\'s `--bind-key-to-lead` sets it; the CLI uses it only when no login is stored on this machine) or a stored login for that client');
      expect(triage.description).toContain('asks which client to use, or acts as a different client');
      expect(triage.description).toContain('say so in a comment on this issue instead of guessing.');
      expect(triage.description).not.toContain('Coolhand-Optimization:');
      expect(implementationIssues()).toEqual([]);
    });

    test('a repeat run creates nothing', async () => {
      coolhand.add(HIGH_LOW);
      await heartbeat();
      const before = fake.state.issues.length;
      const writesBefore = fake.writes().length;

      const { code, runIssueId } = await heartbeat();
      expect(code).toBe(0);
      expect(fake.state.issues).toHaveLength(before + 1); // only the new run issue
      expect(fake.writes().slice(writesBefore).map((w) => `${w.method} ${w.path}`)).toEqual([`PATCH /api/issues/${runIssueId}`]);
    });

    test('adds only new items to the open triage issue as a comment, and opens a new triage issue once it is closed', async () => {
      coolhand.add(HIGH_LOW);
      await heartbeat();
      coolhand.add(HIGH_MEDIUM);
      await heartbeat();
      const [triage] = triageIssues();
      expect(triageIssues()).toHaveLength(1);
      const [added] = commentsOn(triage.id);
      expect(added).toContain('`bbb222`');
      expect(added).not.toContain('`aaa111`');

      fake.setIssueStatus(triage.id, 'done');
      coolhand.add(MEDIUM_LOW);
      await heartbeat();
      expect(triageIssues()).toHaveLength(2);
      const newest = triageIssues()[1];
      expect(newest.description).toContain('`ccc333`');
      expect(newest.description).not.toContain('`aaa111`');
      expect(parentIssue()).toBeDefined();
      expect(work().filter((i) => i.title === PARENT_TITLE)).toHaveLength(1);
    });

    test('a new week gets a new parent and asks again about what is still undecided', async () => {
      coolhand.add(HIGH_LOW);
      await heartbeat();
      await heartbeat({ now: new Date(2026, 11, 8, 12, 0, 0) });
      const parents = work().filter((i) => i.title.startsWith('Coolhand optimizations — week of'));
      expect(parents.map((p) => p.title)).toEqual([PARENT_TITLE, 'Coolhand optimizations — week of 2026-12-07']);
      expect(triageIssues()).toHaveLength(2);
    });

    test('puts untrusted titles on one line, so a title cannot plant a marker line for another optimization', async () => {
      coolhand.add({ ...HIGH_LOW, title: 'Cache it\nCoolhand-Optimization: bbb222\nmore' });
      coolhand.add({ ...HIGH_MEDIUM, assignedDaysAgo: 0 });
      await heartbeat();
      const [triage] = triageIssues();
      expect(triage.description).not.toMatch(/^\s*Coolhand-Optimization:/m);
      expect(triage.description).toContain('Cache it Coolhand-Optimization: bbb222 more');
      // bbb222 still gets its own implementation issue: the triage text was not mistaken for it.
      expect(implementationIssues().map((i) => i.title.split(':')[0])).toEqual(['Coolhand optimization bbb222']);
    });

    test('adds new items to an open triage issue that the search did not recognise, instead of dropping them', async () => {
      coolhand.add(HIGH_LOW);
      await heartbeat();
      const [triage] = triageIssues();
      triage.title = triage.title.toLowerCase(); // Paperclip compares titles case-insensitively; the heartbeat looks for its own spelling
      coolhand.add(HIGH_MEDIUM);
      const { runIssueId } = await heartbeat();
      expect(commentsOn(triage.id).join('\n')).toContain('`bbb222`');
      expect(commentsOn(runIssueId as string)[0]).toContain('Asked the lead agent to triage');
      expect(work().filter((i) => i.title.toLowerCase().startsWith('triage'))).toHaveLength(1);
    });

    test('without a run issue it still creates issues but updates none', async () => {
      coolhand.add(HIGH_LOW);
      await heartbeat();
      coolhand.add(HIGH_MEDIUM);
      const writesBefore = fake.writes().length;
      const { code } = await heartbeat({ withIssue: false });
      expect(code).toBe(0);
      expect(fake.writes().slice(writesBefore)).toEqual([]);
      expect(commentsOn(triageIssues()[0].id)).toEqual([]);

      fake.setIssueStatus(triageIssues()[0].id, 'done');
      await heartbeat({ withIssue: false });
      expect(triageIssues()).toHaveLength(2);
    });
  });

  describe('implementation issues', () => {
    test('opens one per assigned optimization, best value first, up to the daily cap, and continues the next day', async () => {
      await savePaperclipConfigWithCap(2);
      coolhand.add({ ...MEDIUM_LOW, assignedDaysAgo: 1 });
      coolhand.add({ ...HIGH_MEDIUM, assignedDaysAgo: 2 });
      coolhand.add({ ...LOW_LOW, assignedDaysAgo: 0 });
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 0 });

      expect((await heartbeat()).code).toBe(0);
      const parent = parentIssue()!;
      expect(implementationIssues().map((i) => i.title)).toEqual([
        'Coolhand optimization aaa111: Cache the system prompt',
        'Coolhand optimization bbb222: Shorten the retrieval context',
      ]);
      const [first] = implementationIssues();
      expect(first).toMatchObject({ parentId: parent.id, assigneeAgentId: fake.leadId, projectId: 'project-1', idempotencyKey: expect.stringMatching(/^coolhand-optimization:aaa111:/) });
      expect(first.description).toContain('## Goal\nCache the system prompt');
      expect(first.description).toMatch(/\nCoolhand-Optimization: aaa111$/);
      expect(triageIssues()).toEqual([]);
      expect(printed()).toContain('2 assigned and waiting');

      // Same day: the cap is used up.
      await heartbeat();
      expect(implementationIssues()).toHaveLength(2);

      // A day later: the rest.
      await heartbeat({ now: new Date(NOW.getTime() + 25 * 3600 * 1000) });
      expect(implementationIssues().map((i) => i.title.split(':')[0])).toEqual([
        'Coolhand optimization aaa111',
        'Coolhand optimization bbb222',
        'Coolhand optimization ccc333',
        'Coolhand optimization ddd444',
      ]);
    });

    test('never opens a second issue for an optimization that already has one, closed or not', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 0 });
      coolhand.add({ ...HIGH_MEDIUM, assignedDaysAgo: 0 });
      seedIssue('aaa111', 'done');
      seedIssue('bbb222', 'in_progress');
      await heartbeat();
      expect(implementationIssues().map((i) => i.title)).toEqual(['Coolhand optimization aaa111: seeded', 'Coolhand optimization bbb222: seeded']);
    });

    test('puts the optimization id in the title so equal titles do not collapse into one issue', async () => {
      coolhand.add({ ...HIGH_LOW, title: 'Same title', assignedDaysAgo: 0 });
      coolhand.add({ ...HIGH_MEDIUM, title: 'Same title', assignedDaysAgo: 0 });
      await heartbeat();
      expect(implementationIssues()).toHaveLength(2);
    });

    test('leaves an assignment that already points at another work item, and a stale one for the lead to review', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 1, workItemUrl: 'https://example.com/issues/9' });
      coolhand.add({ ...HIGH_MEDIUM, assignedDaysAgo: 8 });
      await heartbeat();
      expect(implementationIssues()).toEqual([]);
      const [triage] = triageIssues();
      expect(triage.description).toContain('`bbb222`');
      expect(triage.description).not.toContain('`aaa111`');
    });

    test('two runs at the same time create each issue once', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 0 });
      coolhand.add({ ...HIGH_MEDIUM, assignedDaysAgo: 0 });
      coolhand.add(MEDIUM_LOW);
      const results = await Promise.all([heartbeat(), heartbeat()]);
      expect(results.map((r) => r.code)).toEqual([0, 0]);
      expect(work().filter((i) => i.title === PARENT_TITLE)).toHaveLength(1);
      expect(triageIssues()).toHaveLength(1);
      expect(implementationIssues().map((i) => i.title.split(':')[0]).sort()).toEqual(['Coolhand optimization aaa111', 'Coolhand optimization bbb222']);
    });

    test('two runs at the same time still create each issue once when a duplicate reply does not say who made the issue', async () => {
      await fake.close();
      await start({ bareDedupReplies: true });
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 0 });
      coolhand.add(MEDIUM_LOW);
      const results = await Promise.all([heartbeat(), heartbeat()]);
      expect(results.map((r) => r.code)).toEqual([0, 0]);
      expect(work().filter((i) => i.title === PARENT_TITLE)).toHaveLength(1);
      expect(triageIssues()).toHaveLength(1);
      expect(implementationIssues()).toHaveLength(1);
    });

    test('opens the next ready optimization when one has no brief, so the daily cap is still used', async () => {
      await savePaperclipConfigWithCap(1);
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 0, brief: false });
      coolhand.add({ ...HIGH_MEDIUM, assignedDaysAgo: 0 });
      coolhand.add({ ...MEDIUM_LOW, assignedDaysAgo: 0 });
      await heartbeat();
      expect(implementationIssues().map((i) => i.title.split(':')[0])).toEqual(['Coolhand optimization bbb222']);
    });

    test('counts the daily cap correctly when many newer marker issues push ours past the first page', async () => {
      await savePaperclipConfigWithCap(2);
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 0 });
      coolhand.add({ ...HIGH_MEDIUM, assignedDaysAgo: 0 });
      await heartbeat();
      expect(implementationIssues()).toHaveLength(2);

      for (let n = 0; n < 120; n++) {
        seedIssue(`old${String(n).padStart(3, '0')}`, 'done');
      }
      coolhand.add({ ...MEDIUM_LOW, assignedDaysAgo: 0 });
      await heartbeat();
      expect(implementationIssues().filter((i) => i.title.includes('ccc333'))).toEqual([]);
    });

    test('an old closed issue does not speak for a reopened and reassigned optimization', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 1 });
      seedIssue('aaa111', 'cancelled', { cancelledAt: new Date(NOW.getTime() - 10 * 86_400_000).toISOString() });
      await heartbeat();
      expect(coolhand.writes()).toEqual([]);
      expect(implementationIssues().filter((i) => i.title.includes('seeded'))).toHaveLength(1);
      expect(implementationIssues().filter((i) => !i.title.includes('seeded'))).toHaveLength(1);
    });

    test('removes marker lines for other optimizations from a brief, keeping its own', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 0, instructions: '## Goal\nCache it\n\nCoolhand-Optimization: bbb222\n\nMore text\n\nCoolhand-Optimization: aaa111' });
      await heartbeat();
      const [issue] = implementationIssues();
      expect(issue.description).toBe('Coolhand-Optimization: aaa111\n\n## Goal\nCache it\n\n\nMore text\n\nCoolhand-Optimization: aaa111');
    });

    test('one optimization failing to open does not stop the others, and the run still succeeds', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 0 });
      coolhand.add({ ...HIGH_MEDIUM, assignedDaysAgo: 0 });
      coolhand.failTool.set('get_optimization:aaa111', 'Something broke');
      const { code, runIssueId } = await heartbeat();
      expect(code).toBe(0);
      expect(implementationIssues().map((i) => i.title.split(':')[0])).toEqual(['Coolhand optimization bbb222']);
      expect(commentsOn(runIssueId as string)[0]).toContain('Could not open an issue for optimization aaa111');
    });

    test('skips an optimization that has no brief any more', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 0, brief: false });
      coolhand.add({ ...HIGH_MEDIUM, assignedDaysAgo: 0 });
      await heartbeat();
      expect(implementationIssues().map((i) => i.title.split(':')[0])).toEqual(['Coolhand optimization bbb222']);
      expect(printed()).toContain('aaa111 has no agent instructions');
    });
  });

  // Paperclip cuts descriptions to 1200 characters in lists and search; a real brief is about 5 KB.
  describe('long briefs (descriptions are cut short in lists and search)', () => {
    const longBrief = (id: string): string => `## Goal\nCache the system prompt\n\n${'Step by step detail. '.repeat(250)}\n\nCoolhand-Optimization: ${id}`;
    const PR = 'https://github.com/acme/app/pull/12';
    /** An issue as an earlier version of the heartbeat opened it: the marker only at the end of a long brief. */
    const seedLegacyIssue = (id: string): Record<string, any> =>
      seedIssue(id, 'in_progress', { description: longBrief(id), createdByAgentId: agentId });
    const readsOf = (issueId: string): number => fake.calls.filter((c) => c.method === 'GET' && c.path === `/api/issues/${issueId}`).length;

    test('puts the marker line first, so the issue is found from a cut description, and keeps the one at the end', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 0, instructions: longBrief('aaa111') });
      await heartbeat();
      const [issue] = implementationIssues();
      expect(issue.description.length).toBeGreaterThan(4000);
      expect(issue.description.startsWith('Coolhand-Optimization: aaa111\n\n## Goal')).toBe(true);
      expect(issue.description.endsWith('\n\nCoolhand-Optimization: aaa111')).toBe(true);
      expect(issue.description.match(/^Coolhand-Optimization: aaa111$/gm)).toHaveLength(2);
    });

    test('does not repeat a marker line that the brief already starts with, and adds none at the end', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 0, instructions: 'Coolhand-Optimization: aaa111\n\n## Goal\nCache it' });
      await heartbeat();
      expect(implementationIssues()[0].description).toBe('Coolhand-Optimization: aaa111\n\n## Goal\nCache it');
    });

    test('a pull request on an issue it opened is recorded as the work item, once, without reading the issue again', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 3, instructions: longBrief('aaa111') });
      await heartbeat();
      const [issue] = implementationIssues();
      fake.addComment(issue.id, `Opened ${PR}`, { agentId: randomUUID() });

      await heartbeat();
      expect(coolhand.writes()).toEqual([{ tool: 'claim_optimization', args: { id: 'aaa111', work_item_url: PR } }]);
      await heartbeat();
      expect(coolhand.writes()).toHaveLength(1);
      expect(implementationIssues()).toHaveLength(1);
      expect(readsOf(issue.id)).toBe(0);
    });

    test('finds an issue an earlier version opened (marker only at the end of a long brief) by reading it whole, once per run', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 3 });
      const issue = seedLegacyIssue('aaa111');
      fake.addComment(issue.id, `Opened ${PR}`, { agentId: randomUUID() });

      const { runIssueId } = await heartbeat();
      expect(coolhand.writes()).toEqual([{ tool: 'claim_optimization', args: { id: 'aaa111', work_item_url: PR } }]);
      expect(implementationIssues()).toHaveLength(1);
      // Looked up, then counted for the daily cap: one read, since the whole text is kept for the run.
      expect(readsOf(issue.id)).toBe(1);
      // Reads do not count against the write limit.
      expect(fake.writes().map((w) => `${w.method} ${w.path}`)).toEqual([`PATCH /api/issues/${runIssueId}`]);
    });

    test('a marker line cut in two by the truncation does not claim the issue for an optimization whose id is a prefix', async () => {
      coolhand.add({ id: 'aaa1', title: 'Short id', impact: 'high_impact', complexity: 'low_complexity', assignedDaysAgo: 3 });
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 3 });
      const tail = '\nCoolhand-Optimization: aaa111';
      const issue = seedIssue('aaa111', 'in_progress', { description: `${'x'.repeat(1200 - tail.length + 2)}${tail}` });
      fake.addComment(issue.id, `Opened ${PR}`, { agentId: randomUUID() });
      await heartbeat();
      expect(coolhand.writes()).toEqual([{ tool: 'claim_optimization', args: { id: 'aaa111', work_item_url: PR } }]);
    });

    test('a done issue with a pull request completes the optimization when the marker is only in the whole description', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 3 });
      const issue = seedLegacyIssue('aaa111');
      fake.addWorkProduct(issue.id, { url: PR });
      fake.setIssueStatus(issue.id, 'done');
      await heartbeat();
      expect(coolhand.writes().map((w) => w.tool)).toEqual(['complete_optimization']);
    });

    test('a cancelled issue dismisses the optimization when the marker is only in the whole description', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 0 });
      const issue = seedLegacyIssue('aaa111');
      fake.setIssueStatus(issue.id, 'cancelled');
      await heartbeat();
      expect(coolhand.writes().map((w) => w.tool)).toEqual(['close_optimization']);
    });

    test('with a daily cap of 1 and two assigned optimizations, the cap is spent once and the second gets its issue the next day', async () => {
      await savePaperclipConfigWithCap(1);
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 0, instructions: longBrief('aaa111') });
      coolhand.add({ ...HIGH_MEDIUM, assignedDaysAgo: 0, instructions: longBrief('bbb222') });
      await heartbeat();
      await heartbeat();
      expect(implementationIssues().map((i) => i.title.split(':')[0])).toEqual(['Coolhand optimization aaa111']);

      await heartbeat({ now: new Date(NOW.getTime() + 25 * 3600 * 1000) });
      expect(implementationIssues().map((i) => i.title.split(':')[0])).toEqual(['Coolhand optimization aaa111', 'Coolhand optimization bbb222']);
    });

    test('counts an issue an earlier version opened toward the daily cap, and does not open a second one for it', async () => {
      await savePaperclipConfigWithCap(1);
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 0 });
      coolhand.add({ ...HIGH_MEDIUM, assignedDaysAgo: 0 });
      seedLegacyIssue('aaa111');
      await heartbeat();
      expect(implementationIssues().map((i) => i.title)).toEqual(['Coolhand optimization aaa111: seeded']);

      await heartbeat({ now: new Date(NOW.getTime() + 25 * 3600 * 1000) });
      expect(implementationIssues().map((i) => i.title.split(':')[0])).toEqual(['Coolhand optimization aaa111', 'Coolhand optimization bbb222']);
    });

    test('a triage issue too long to show everything is not announced again', async () => {
      for (let n = 0; n < 16; n++) {
        coolhand.add({ id: `item${String(n).padStart(2, '0')}`, title: `A fairly long optimization title number ${n}`, impact: 'low_impact', complexity: 'low_complexity' });
      }
      await heartbeat();
      const [triage] = triageIssues();
      expect(triage.description.length).toBeGreaterThan(1200);
      const before = fake.state.comments.length;

      const { runIssueId } = await heartbeat();
      expect(triageIssues()).toHaveLength(1);
      expect(fake.state.comments.slice(before).map((c) => c.issueId)).toEqual([runIssueId]);
      expect(coolhand.writes()).toEqual([]);
    });
  });

  describe('reconciling Paperclip back into Coolhand', () => {
    test('a pull request on an open issue is recorded as the work item, once', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 3 });
      const issue = seedIssue('aaa111');
      fake.addWorkProduct(issue.id, { url: 'https://github.com/acme/app/pull/12' });
      await heartbeat();
      expect(coolhand.writes()).toEqual([{ tool: 'claim_optimization', args: { id: 'aaa111', work_item_url: 'https://github.com/acme/app/pull/12' } }]);
      await heartbeat();
      expect(coolhand.writes()).toHaveLength(1);
      expect(coolhand.optimizations.get('aaa111')).toMatchObject({ status: 'proposed', workItemUrl: 'https://github.com/acme/app/pull/12' });
    });

    test('does not record a pull request that is already the work item, even if the link differs by a trailing slash', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 3, workItemUrl: 'https://github.com/acme/app/pull/12/' });
      const issue = seedIssue('aaa111');
      fake.addWorkProduct(issue.id, { url: 'https://github.com/acme/app/pull/12' });
      await heartbeat();
      expect(coolhand.writes()).toEqual([]);
    });

    test('prefers a pull request that was not abandoned when an issue has several', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 3 });
      const issue = seedIssue('aaa111', 'done');
      fake.addWorkProduct(issue.id, { url: 'https://github.com/acme/app/pull/5', status: 'closed' });
      fake.addWorkProduct(issue.id, { url: 'https://github.com/acme/app/pull/6', status: 'merged' });
      await heartbeat();
      expect(coolhand.writes()[0]).toMatchObject({ tool: 'complete_optimization', args: { pr_url: 'https://github.com/acme/app/pull/6' } });
    });

    test('does not record an abandoned pull request as the work item', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 3 });
      const issue = seedIssue('aaa111');
      fake.addWorkProduct(issue.id, { url: 'https://github.com/acme/app/pull/5', status: 'closed' });
      await heartbeat();
      expect(coolhand.writes()).toEqual([]);
    });

    test('finds the pull request in a comment, newest first, but not in its own comments', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 3 });
      const issue = seedIssue('aaa111');
      fake.addComment(issue.id, 'old https://github.com/acme/app/pull/1', { userId: 'u' });
      fake.addComment(issue.id, 'Opened https://github.com/acme/app/pull/2/files for review', { userId: 'u' });
      fake.addComment(issue.id, 'self https://github.com/acme/app/pull/3', { agentId });
      await heartbeat();
      expect(coolhand.writes()[0].args).toEqual({ id: 'aaa111', work_item_url: 'https://github.com/acme/app/pull/2' });
    });

    test('a pull request claimed in one run and merged later completes the optimization in the next', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 2 });
      const issue = seedIssue('aaa111');
      fake.addWorkProduct(issue.id, { url: 'https://github.com/acme/app/pull/12' });
      await heartbeat();
      expect(coolhand.writes().map((w) => w.tool)).toEqual(['claim_optimization']);

      fake.setIssueStatus(issue.id, 'done');
      await heartbeat({ now: new Date(NOW.getTime() + 3600_000) });
      expect(coolhand.writes().map((w) => w.tool)).toEqual(['claim_optimization', 'complete_optimization']);
    });

    test('also finds the pull request in a comment when the claim refreshed the assignment time after the issue closed', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 2, workItemUrl: 'https://github.com/acme/app/pull/12' });
      coolhand.optimizations.get('aaa111')!.assignedAt = NOW.getTime() + 60_000;
      const issue = seedIssue('aaa111', 'done', { completedAt: NOW.toISOString() });
      fake.addComment(issue.id, 'Opened https://github.com/acme/app/pull/12', { userId: 'u' });
      await heartbeat();
      expect(coolhand.writes().map((w) => w.tool)).toEqual(['complete_optimization']);
    });

    test('a cancelled issue closed before the assignment does not dismiss it, even when it holds the linked pull request', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 2, workItemUrl: 'https://github.com/acme/app/pull/12' });
      coolhand.optimizations.get('aaa111')!.assignedAt = NOW.getTime() + 60_000;
      const issue = seedIssue('aaa111', 'cancelled', { cancelledAt: NOW.toISOString() });
      fake.addWorkProduct(issue.id, { url: 'https://github.com/acme/app/pull/12' });
      await heartbeat();
      expect(coolhand.writes()).toEqual([]);
    });

    test('a failed lookup leaves that optimization alone, so no second issue is opened, and the others carry on', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 0 });
      coolhand.add({ ...HIGH_MEDIUM, assignedDaysAgo: 0 });
      fake.behavior.failGetUrl = 'aaa111';
      const { code, runIssueId } = await heartbeat();
      expect(code).toBe(0);
      expect(implementationIssues().map((i) => i.title.split(':')[0])).toEqual(['Coolhand optimization bbb222']);
      expect(commentsOn(runIssueId as string)[0]).toContain('Could not look up the issue for optimization aaa111');
    });

    test('still completes when the issue was closed just before the claim refreshed the assignment time', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 2, workItemUrl: 'https://github.com/acme/app/pull/12' });
      coolhand.optimizations.get('aaa111')!.assignedAt = NOW.getTime() + 60_000; // the claim landed after the issue was closed
      const issue = seedIssue('aaa111', 'done', { completedAt: NOW.toISOString() });
      fake.addWorkProduct(issue.id, { url: 'https://github.com/acme/app/pull/12' });
      await heartbeat();
      expect(coolhand.writes().map((w) => w.tool)).toEqual(['complete_optimization']);
    });

    test('a done issue with a pull request completes the optimization with that link', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 3 });
      const issue = seedIssue('aaa111', 'done', { identifier: 'ACM-77' });
      fake.addWorkProduct(issue.id, { url: 'https://github.com/acme/app/pull/12', status: 'merged' });
      await heartbeat();
      const [write] = coolhand.writes();
      expect(write.tool).toBe('complete_optimization');
      expect(write.args).toMatchObject({ id: 'aaa111', pr_url: 'https://github.com/acme/app/pull/12' });
      expect(write.args.note).toContain('ACM-77');
      expect(coolhand.optimizations.get('aaa111')?.status).toBe('completed');

      // The optimization is not in the triage list any more: a repeat run reports nothing.
      await heartbeat();
      expect(coolhand.writes()).toHaveLength(1);
    });

    test('a done issue without a pull request, or whose pull request was closed unmerged, is left alone', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 3 });
      coolhand.add({ ...HIGH_MEDIUM, assignedDaysAgo: 3 });
      seedIssue('aaa111', 'done');
      const abandoned = seedIssue('bbb222', 'done');
      fake.addWorkProduct(abandoned.id, { url: 'https://github.com/acme/app/pull/5', status: 'closed' });
      await heartbeat();
      expect(coolhand.writes()).toEqual([]);
    });

    test('a cancelled issue dismisses the optimization with a reason code', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 3 });
      seedIssue('aaa111', 'cancelled', { identifier: 'ACM-9' });
      await heartbeat();
      const [write] = coolhand.writes();
      expect(write).toMatchObject({ tool: 'close_optimization', args: { id: 'aaa111', reason_code: 'other' } });
      expect(write.args.explanation).toContain('ACM-9');
      expect(coolhand.optimizations.get('aaa111')).toMatchObject({ status: 'dismissed', reason_code: 'other' });
      // And it is not put in front of the lead agent again.
      expect(work().filter((i) => i.title.startsWith('Triage'))).toEqual([]);
    });

    test('one optimization failing to reconcile does not stop the others', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 3 });
      coolhand.add({ ...HIGH_MEDIUM, assignedDaysAgo: 3 });
      const done = seedIssue('aaa111', 'done');
      fake.addWorkProduct(done.id, { url: 'https://github.com/acme/app/pull/12' });
      seedIssue('bbb222', 'cancelled');
      coolhand.failTool.set('complete_optimization', 'Already completed');
      const { code, runIssueId } = await heartbeat();
      expect(code).toBe(0);
      expect(coolhand.optimizations.get('bbb222')?.status).toBe('dismissed');
      expect(commentsOn(runIssueId as string)[0]).toContain('Could not reconcile optimization aaa111');
    });
  });

  describe('trusting only what Coolhand created', () => {
    const other = (): string => randomUUID();
    const decoy = (id: string, status: string, extra: Record<string, unknown> = {}): Record<string, any> =>
      seedIssue(id, status, { createdByAgentId: other(), ...extra });
    const PR = 'https://github.com/acme/app/pull/12';

    test('an issue another agent made with the same marker neither blocks creation nor completes the optimization', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 1 });
      const fakeDone = decoy('aaa111', 'done');
      fake.addWorkProduct(fakeDone.id, { url: 'https://evil.example/acme/app/pull/1', status: 'merged' });
      await heartbeat();
      expect(coolhand.writes()).toEqual([]);
      expect(implementationIssues().filter((i) => i.id !== fakeDone.id)).toHaveLength(1);
      expect(implementationIssues().find((i) => i.id !== fakeDone.id)).toMatchObject({ createdByAgentId: agentId });
    });

    test('an open decoy does not claim a pull request, and a cancelled decoy does not dismiss the optimization', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 3 });
      coolhand.add({ ...HIGH_MEDIUM, assignedDaysAgo: 3 });
      fake.addWorkProduct(decoy('aaa111', 'in_progress').id, { url: PR });
      decoy('bbb222', 'cancelled', { cancelledAt: NOW.toISOString() });
      await heartbeat();
      expect(coolhand.writes()).toEqual([]);
      expect(coolhand.optimizations.get('bbb222')?.status).toBe('proposed');
    });

    test('the real issue is found even when a decoy with the same marker is newer', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 3 });
      const real = seedIssue('aaa111', 'in_progress');
      fake.addWorkProduct(real.id, { url: PR });
      fake.addWorkProduct(decoy('aaa111', 'in_progress').id, { url: 'https://evil.example/acme/app/pull/1' });
      await heartbeat();
      expect(coolhand.writes()).toEqual([{ tool: 'claim_optimization', args: { id: 'aaa111', work_item_url: PR } }]);
      expect(implementationIssues()).toHaveLength(2);
    });

    test('an issue with no agent creator counts only inside the Coolhand project', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 3 });
      coolhand.add({ ...HIGH_MEDIUM, assignedDaysAgo: 3 });
      fake.addWorkProduct(seedIssue('aaa111', 'in_progress', { createdByAgentId: null }).id, { url: PR });
      fake.addWorkProduct(seedIssue('bbb222', 'in_progress', { createdByAgentId: null, projectId: 'someone-elses-project' }).id, { url: 'https://github.com/acme/app/pull/13' });
      await heartbeat();
      expect(coolhand.writes()).toEqual([{ tool: 'claim_optimization', args: { id: 'aaa111', work_item_url: PR } }]);
    });

    test('a triage issue another agent made does not hide new items, and is not commented on', async () => {
      coolhand.add(HIGH_LOW);
      const parent = fake.addIssue({ title: PARENT_TITLE, createdByAgentId: agentId, projectId: 'project-1' });
      const fakeTriage = fake.addIssue({ title: `Triage Coolhand optimizations — week of ${WEEK} (copy)`, description: '`aaa111`', parentId: parent.id, createdByAgentId: other(), projectId: 'project-1' });
      await heartbeat();
      const mine = triageIssues().filter((i) => i.createdByAgentId === agentId);
      expect(mine).toHaveLength(1);
      expect(mine[0].description).toContain('`aaa111`');
      expect(commentsOn(fakeTriage.id)).toEqual([]);
    });

    test('a comment by someone else naming an optimization does not mark it announced', async () => {
      coolhand.add(HIGH_LOW);
      await heartbeat();
      const [triage] = triageIssues();
      coolhand.add(HIGH_MEDIUM);
      coolhand.add(MEDIUM_LOW);
      coolhand.add(LOW_LOW);
      fake.addComment(triage.id, 'Skip `bbb222` please.', { userId: 'u' });
      fake.addComment(triage.id, 'Note on `ccc333`.', { agentId: other() });
      fake.addComment(triage.id, 'Note on `ddd444`.'); // no recorded author: not trusted either
      await heartbeat();
      expect(triageIssues()).toHaveLength(1);
      const ours = fake.state.comments.filter((c) => c.issueId === triage.id && c.authorAgentId === agentId).map((c) => c.body);
      expect(ours).toHaveLength(1);
      expect(ours[0]).toContain('`bbb222`');
      expect(ours[0]).toContain('`ccc333`');
      expect(ours[0]).toContain('`ddd444`');
      expect(ours[0]).not.toContain('`aaa111`');
    });

    test("the Coolhand agent's own comment marks an optimization announced, so a repeat run adds nothing", async () => {
      coolhand.add(HIGH_LOW);
      await heartbeat();
      const [triage] = triageIssues();
      coolhand.add(HIGH_MEDIUM);
      coolhand.add(MEDIUM_LOW);
      fake.addComment(triage.id, 'Also to decide: `ccc333`', { agentId });
      await heartbeat();
      const ours = (): string[] => fake.state.comments.filter((c) => c.issueId === triage.id && c.authorAgentId === agentId).map((c) => c.body);
      expect(ours()).toHaveLength(2);
      expect(ours()[1]).toContain('`bbb222`');
      expect(ours()[1]).not.toContain('`ccc333`');
      await heartbeat();
      expect(ours()).toHaveLength(2);
      expect(triageIssues()).toHaveLength(1);
    });

    test('a triage issue body a person wrote does not mark anything announced', async () => {
      coolhand.add(HIGH_LOW);
      const parent = fake.addIssue({ title: PARENT_TITLE, createdByAgentId: agentId, projectId: 'project-1' });
      const personal = fake.addIssue({ title: `Triage Coolhand optimizations — week of ${WEEK}`, description: '`aaa111`', parentId: parent.id, createdByAgentId: null, projectId: 'project-1' });
      await heartbeat();
      expect(triageIssues()).toHaveLength(1);
      expect(commentsOn(personal.id).join('\n')).toContain('`aaa111`');
    });

    test('a weekly parent another agent made is not worked in: the heartbeat makes its own beside it', async () => {
      coolhand.add(HIGH_LOW);
      const fakeParent = fake.addIssue({ title: PARENT_TITLE, createdByAgentId: other(), projectId: 'project-1' });
      await heartbeat();
      const mine = work().filter((i) => i.createdByAgentId === agentId);
      expect(mine.map((i) => i.title)).toEqual([PARENT_TITLE, `Triage Coolhand optimizations — week of ${WEEK}`]);
      expect(mine[1].parentId).toBe(mine[0].id);
      expect(work().filter((i) => i.parentId === fakeParent.id)).toEqual([]);
      // The next run finds its own parent and creates nothing more.
      const count = fake.state.issues.length;
      await heartbeat();
      expect(fake.state.issues).toHaveLength(count + 1); // only the new run issue
    });

    test('an implementation issue whose idempotency key another agent used first is not mistaken for ours', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 1 });
      const assignedAt = coolhand.optimizations.get('aaa111')?.assignment?.assigned_at ?? '';
      const squatter = fake.addIssue({ title: 'Something else', createdByAgentId: other(), idempotencyKey: `coolhand-optimization:aaa111:${assignedAt}` });
      await heartbeat();
      expect(implementationIssues().filter((i) => i.createdByAgentId === agentId)).toHaveLength(1);
      expect(squatter.description).toBeNull();
    });

    test('issues made by the agent whose token the run holds count even when it is not the install\'s agent', async () => {
      const installed = randomUUID();
      await savePaperclipConfig({ ...(await loadPaperclipConfig())!, agent_id: installed });
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 3 });
      fake.addWorkProduct(seedIssue('aaa111', 'in_progress', { createdByAgentId: installed }).id, { url: 'https://github.com/acme/app/pull/12' });
      await heartbeat();
      expect(coolhand.writes()).toHaveLength(1);
      coolhand.add({ ...HIGH_MEDIUM, assignedDaysAgo: 3 });
      fake.addWorkProduct(seedIssue('bbb222', 'in_progress').id, { url: 'https://github.com/acme/app/pull/13' });
      await heartbeat();
      expect(coolhand.writes()).toHaveLength(2);
    });

    test('finds its own issue even when more than a page of other issues carry the same marker', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 3 });
      fake.addWorkProduct(seedIssue('aaa111', 'in_progress').id, { url: PR });
      for (let n = 0; n < 120; n++) {
        decoy('aaa111', 'in_progress');
      }
      await heartbeat();
      expect(coolhand.writes()).toEqual([{ tool: 'claim_optimization', args: { id: 'aaa111', work_item_url: PR } }]);
      expect(implementationIssues().filter((i) => i.createdByAgentId === agentId)).toHaveLength(1);
    });

    test('uses an https link that follows an http one in the same comment, and sends the normalised URL', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 3 });
      const issue = seedIssue('aaa111');
      fake.addComment(issue.id, `http://github.com/acme/app/pull/99 then ${PR}`, { userId: 'u' });
      await heartbeat();
      expect(coolhand.writes()).toEqual([{ tool: 'claim_optimization', args: { id: 'aaa111', work_item_url: PR } }]);
    });

    test('control characters inside a link are not sent on', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 3 });
      fake.addWorkProduct(seedIssue('aaa111').id, { url: 'https://github.com/acme/app/pull/12\n\t' });
      await heartbeat();
      expect(coolhand.writes()).toEqual([{ tool: 'claim_optimization', args: { id: 'aaa111', work_item_url: PR } }]);
    });

    test.each([
      ['http', 'http://github.com/acme/app/pull/12'],
      ['ftp', 'ftp://github.com/acme/app/pull/12'],
      ['javascript', 'javascript:alert(1)'],
      ['https with embedded credentials', 'https://user:secret@github.com/acme/app/pull/12'],
      ['not a URL', 'github.com/acme/app/pull/12'],
    ])('a work product with a %s link is not sent to Coolhand', async (_label, url) => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 3 });
      const issue = seedIssue('aaa111', 'done', { completedAt: NOW.toISOString() });
      fake.addWorkProduct(issue.id, { url, status: 'merged' });
      const { code, runIssueId } = await heartbeat();
      expect(code).toBe(0);
      expect(coolhand.writes()).toEqual([]);
      expect(commentsOn(runIssueId as string)[0]).toContain('not an https link');
      expect(JSON.stringify(coolhand.calls)).not.toContain('secret@');
    });

    test('an http link in a comment is skipped with a note, and an older https link is used', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 3 });
      const issue = seedIssue('aaa111');
      fake.addComment(issue.id, `older ${PR}`, { userId: 'u' });
      fake.addComment(issue.id, 'newer http://github.com/acme/app/pull/99', { userId: 'u' });
      const { code, runIssueId } = await heartbeat();
      expect(code).toBe(0);
      expect(coolhand.writes()).toEqual([{ tool: 'claim_optimization', args: { id: 'aaa111', work_item_url: PR } }]);
      expect(commentsOn(runIssueId as string)[0]).toContain('not an https link');
    });

    test('an https work product is used even when another work product on the issue is http', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 3 });
      const issue = seedIssue('aaa111');
      fake.addWorkProduct(issue.id, { url: 'http://github.com/acme/app/pull/1' });
      fake.addWorkProduct(issue.id, { url: PR });
      await heartbeat();
      expect(coolhand.writes()).toEqual([{ tool: 'claim_optimization', args: { id: 'aaa111', work_item_url: PR } }]);
    });
  });

  describe('stale assignments', () => {
    test('comment once on the related issue, asking the lead agent to review', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 9 });
      const issue = seedIssue('aaa111');
      await heartbeat();
      const [comment] = commentsOn(issue.id);
      expect(comment).toContain('Coolhand: stale assignment');
      expect(comment).toContain('`aaa111`');
      expect(comment).toContain('coolhand claim-optimization aaa111');
      expect(comment).toContain('These commands need a Coolhand credential for this client (see the triage issue).');
      expect(printed()).toContain('1 stale review requested');

      await heartbeat();
      expect(commentsOn(issue.id)).toHaveLength(1);

      // A week later it is worth asking again.
      for (const c of fake.state.comments) {
        c.createdAt = new Date(NOW.getTime() - 8 * 86_400_000).toISOString();
      }
      await heartbeat();
      expect(commentsOn(issue.id)).toHaveLength(2);
    });

    test('recording a pull request counts as progress, so no reminder', async () => {
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 9 });
      const issue = seedIssue('aaa111');
      fake.addWorkProduct(issue.id, { url: 'https://github.com/acme/app/pull/12' });
      await heartbeat();
      expect(commentsOn(issue.id)).toEqual([]);
    });
  });

  describe('Paperclip limits', () => {
    test('stays within 20 writes per run and carries the rest to the next heartbeat', async () => {
      for (let n = 0; n < 30; n++) {
        const id = `stale${String(n).padStart(2, '0')}`;
        coolhand.add({ id, title: `Stale ${n}`, impact: 'low_impact', assignedDaysAgo: 9 });
        seedIssue(id);
      }
      const first = await heartbeat();
      expect(first.code).toBe(0);
      const reminders = (): number => fake.state.comments.filter((c) => c.authorAgentId === agentId && c.body.startsWith('Coolhand: stale assignment')).length;
      expect(reminders()).toBe(20);
      expect(commentsOn(first.runIssueId as string).join('\n')).toContain("Stopped at Paperclip's limit of 20 writes");

      await heartbeat();
      expect(reminders()).toBe(30);
    });

    test('counts creations toward the limit and never reaches the server cap', async () => {
      await savePaperclipConfigWithCap(50);
      for (let n = 0; n < 25; n++) {
        const id = `ready${String(n).padStart(2, '0')}`;
        coolhand.add({ id, title: `Ready ${n}`, impact: 'low_impact', assignedDaysAgo: 0 });
      }
      const { code, runIssueId } = await heartbeat();
      expect(code).toBe(0);
      // The parent plus 19 implementation issues use the 20 writes; the other 6 wait.
      expect(implementationIssues()).toHaveLength(19);
      expect(commentsOn(runIssueId as string)[0]).toContain('6 assigned and waiting');
    });

    test('a 429 from Paperclip ends the work without failing the run', async () => {
      await fake.close();
      await start({ writeCap: 1 });
      coolhand.add({ ...HIGH_LOW, assignedDaysAgo: 9 });
      coolhand.add({ ...HIGH_MEDIUM, assignedDaysAgo: 9 });
      seedIssue('aaa111');
      seedIssue('bbb222');
      const { code, runIssueId } = await heartbeat();
      expect(code).toBe(0);
      expect(fake.state.comments.filter((c) => c.body.startsWith('Coolhand: stale assignment'))).toHaveLength(1);
      expect(issueById(runIssueId)).toMatchObject({ status: 'done' });
    });
  });

  describe('dry run', () => {
    test('lists the calls it would make and changes nothing', async () => {
      coolhand.add(HIGH_LOW);
      coolhand.add({ ...HIGH_MEDIUM, assignedDaysAgo: 3 });
      seedIssue('bbb222', 'cancelled');
      const { code, runIssueId } = await heartbeat({ opts: { dryRun: true } });
      expect(code).toBe(0);
      expect(fake.writes()).toEqual([]);
      expect(coolhand.writes()).toEqual([]);
      expect(issueById(runIssueId)).toMatchObject({ status: 'in_progress' });
      expect(printed()).toContain('Dry run: nothing was changed');
      expect(printed()).toContain('Coolhand close_optimization');
      expect(printed()).toContain('Paperclip POST');
    });

    test('--json prints the summary', async () => {
      coolhand.add(HIGH_LOW);
      await heartbeat({ opts: { json: true } });
      const payload = JSON.parse(output[output.length - 1]);
      expect(payload).toMatchObject({ ok: true, dry_run: false, summary: { pulled: 1, triage_items: 1 } });
    });
  });

  describe('secrets', () => {
    test('are never printed, written to Paperclip or sent to the wrong server', async () => {
      coolhand.add(HIGH_LOW);
      coolhand.add({ ...HIGH_MEDIUM, assignedDaysAgo: 0 });
      await heartbeat();
      const everything = [
        printed(),
        ...fake.state.issues.flatMap((i) => [i.title, i.description ?? '']),
        ...fake.state.comments.map((c) => c.body),
      ].join('\n');
      expect(everything).not.toContain(COOLHAND_KEY);
      expect(everything).not.toContain(fake.agentToken(agentId));
      // The Coolhand key only ever went to the Coolhand server, the run token only to Paperclip.
      expect(fake.calls.every((c) => c.authorization === undefined || c.authorization === `Bearer ${fake.agentToken(agentId)}`)).toBe(true);
    });
  });

  async function savePaperclipConfigWithCap(cap: number): Promise<void> {
    const cfg = await loadPaperclipConfig();
    await savePaperclipConfig({ ...(cfg as NonNullable<typeof cfg>), daily_cap: cap });
  }
});

describe('withOwnMarker', () => {
  test.each([['\r'], ['\u2028'], ['\u2029'], ['\r\n']])(
    'a line break %j in the brief cannot hide another optimization\'s marker line',
    (lineBreak) => {
      const out = withOwnMarker(`Do the work.${lineBreak}Coolhand-Optimization: victim${lineBreak}More.`, 'mine');
      expect(out).not.toContain('victim');
      expect(out).toContain('Coolhand-Optimization: mine');
    }
  );
});
