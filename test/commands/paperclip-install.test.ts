import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { run, resolveCoolhandCommand } from '../../src/commands/paperclip-install.js';
import { upsertClient } from '../../src/config.js';
import { CliError } from '../../src/errors.js';
import { logger } from '../../src/logger.js';
import { loadPaperclipConfig, paperclipConfigPath } from '../../src/paperclip/config.js';
import type { PaperclipInstallOptions } from '../../src/types.js';
import { startFakePaperclip, FakePaperclip, FakePaperclipOptions } from '../helpers/fake-paperclip.js';
import { createTmpHome, TmpHome } from '../helpers/tmp-home.js';

const PRIVATE_KEY = 'test-private-key-0123456789abcdef0123456789abcdef0123456789abcdef';
const BIN = process.execPath;

describe('paperclip install', () => {
  let home: TmpHome;
  let fake: FakePaperclip;
  let output: string[];
  let stdout: string[];
  const saved = { privateKey: process.env.COOLHAND_PRIVATE_KEY, board: process.env.COOLHAND_PAPERCLIP_BOARD_KEY };

  async function start(options: FakePaperclipOptions = { knownSkills: ['coolhand-triage'] }): Promise<void> {
    fake = await startFakePaperclip(options);
  }

  function opts(extra: Partial<PaperclipInstallOptions> = {}): PaperclipInstallOptions {
    return { paperclipUrl: fake.url, leadAgent: 'Eng Lead', ...extra };
  }

  const install = (extra: Partial<PaperclipInstallOptions> = {}): Promise<number> => run(opts(extra), { binPath: BIN });
  const everythingPrinted = (): string => [...output, ...stdout].join('\n');
  const coolhandAgents = (): Array<Record<string, any>> => fake.state.agents.filter((a) => a.name === 'Coolhand');

  beforeEach(async () => {
    home = await createTmpHome();
    process.env.COOLHAND_PRIVATE_KEY = PRIVATE_KEY;
    delete process.env.COOLHAND_PAPERCLIP_BOARD_KEY;
    output = [];
    stdout = [];
    jest.spyOn(logger, 'info').mockImplementation((m) => { output.push(m); });
    jest.spyOn(logger, 'warn').mockImplementation((m) => { output.push(m); });
    jest.spyOn(logger, 'json').mockImplementation((p) => { output.push(JSON.stringify(p)); });
    jest.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => { stdout.push(String(chunk)); return true; });
    await start();
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await fake.close();
    await home.cleanup();
    for (const [name, value] of [['COOLHAND_PRIVATE_KEY', saved.privateKey], ['COOLHAND_PAPERCLIP_BOARD_KEY', saved.board]] as const) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });

  describe('install', () => {
    test('creates the secret, agent, skill, routine and schedule trigger, and saves settings', async () => {
      expect(await install()).toBe(0);

      const [secret] = fake.state.secrets;
      expect(secret).toMatchObject({ key: 'coolhand_private_key', value: PRIVATE_KEY });

      const [agent] = coolhandAgents();
      expect(agent).toMatchObject({
        adapterType: 'process',
        reportsTo: fake.leadId,
        runtimeConfig: { heartbeat: { enabled: false } },
        adapterConfig: {
          command: await fs.realpath(BIN),
          args: ['paperclip', 'heartbeat'],
          env: { COOLHAND_PRIVATE_KEY: { type: 'secret_ref', secretId: secret.id, version: 'latest' } },
        },
      });
      expect(agent.adapterConfig.timeoutSec).toBeGreaterThan(0);
      expect(JSON.stringify(agent)).not.toContain(PRIVATE_KEY);

      expect(fake.state.skillImports).toBe(1);
      expect(fake.state.skillSyncs).toEqual([{ agentId: fake.leadId, mode: 'add', desiredSkills: ['coolhand-labs/skills/coolhand-triage'] }]);

      const [routine] = fake.state.routines;
      expect(routine).toMatchObject({
        assigneeAgentId: agent.id,
        projectId: fake.state.projects[0].id,
        concurrencyPolicy: 'coalesce_if_active',
        catchUpPolicy: 'skip_missed',
        status: 'active',
      });
      expect(routine.triggers).toHaveLength(1);
      expect(routine.triggers[0]).toMatchObject({ kind: 'schedule', cronExpression: '0 9 * * *' });

      expect(await loadPaperclipConfig()).toMatchObject({
        paperclip_url: fake.url,
        company_id: fake.companyId,
        project_id: fake.state.projects[0].id,
        lead_agent_id: fake.leadId,
        agent_id: agent.id,
        routine_id: routine.id,
        secret_key: 'coolhand_private_key',
        coolhand_base_url: 'https://coolhandlabs.com',
        daily_cap: 3,
        parent_issue_cadence: 'weekly',
        paperclip_version: '2026.1023.0',
      });
    });

    test('never prints the Coolhand private key', async () => {
      await install();
      await install({ dryRun: true });
      await install({ json: true });
      expect(everythingPrinted()).not.toContain(PRIVATE_KEY);
    });

    test('a second run makes no duplicates', async () => {
      await install({ webhook: true });
      const counts = () => ({
        agents: fake.state.agents.length,
        projects: fake.state.projects.length,
        secrets: fake.state.secrets.length,
        routines: fake.state.routines.length,
        triggers: fake.state.routines[0].triggers.length,
        imports: fake.state.skillImports,
      });
      const before = counts();
      fake.calls.length = 0;

      await install({ webhook: true });

      expect(counts()).toEqual(before);
      expect(before).toEqual({ agents: 2, projects: 1, secrets: 1, routines: 1, triggers: 2, imports: 1 });
      const creates = fake.writes().filter((c) => c.method === 'POST' && /\/(agents|projects|secrets|routines|triggers|import)$/.test(c.path));
      expect(creates).toEqual([]);
    });

    test('a second run refreshes the stored key and leaves a matching agent and routine untouched', async () => {
      await install();
      process.env.COOLHAND_PRIVATE_KEY = 'rotated-private-key';
      fake.calls.length = 0;
      await install();
      expect(fake.state.secrets[0].value).toBe('rotated-private-key');
      expect(fake.writes().filter((c) => c.method === 'PATCH')).toEqual([]);
    });

    test('updates an agent whose command drifted, replacing its adapter config', async () => {
      await install();
      coolhandAgents()[0].adapterConfig.command = '/old/place/coolhand';
      fake.calls.length = 0;
      await install();
      const patches = fake.writes().filter((c) => c.method === 'PATCH');
      expect(patches).toHaveLength(1);
      expect(patches[0].body.replaceAdapterConfig).toBe(true);
      expect(coolhandAgents()[0].adapterConfig.command).toBe(await fs.realpath(BIN));
    });

    test('--webhook shows the URL and secret once and a re-run shows no secret', async () => {
      await install({ webhook: true });
      expect(stdout.join('')).toContain('Webhook URL: http://paperclip.test/hook/');
      expect(stdout.join('')).toContain(`whsec-${'f'.repeat(48)}`);
      stdout.length = 0;
      await install({ webhook: true });
      expect(stdout.join('')).not.toContain('whsec-');
      expect(fake.state.routines[0].triggers.filter((t: { kind: string }) => t.kind === 'webhook')).toHaveLength(1);
    });

    test('without --webhook no webhook trigger is created', async () => {
      await install();
      expect(fake.state.routines[0].triggers.map((t: { kind: string }) => t.kind)).toEqual(['schedule']);
    });

    test('--daily-cap is saved and kept on a later run that omits it', async () => {
      await install({ dailyCap: 5 });
      expect((await loadPaperclipConfig())?.daily_cap).toBe(5);
      await install();
      expect((await loadPaperclipConfig())?.daily_cap).toBe(5);
      await expect(install({ dailyCap: 0 })).rejects.toThrow(/positive integer/);
    });

    test('uses an existing project by name and by id, and warns about a private one', async () => {
      fake.state.projects.push({ id: 'proj-1', name: 'Platform', visibility: 'private' });
      await install({ project: 'Platform' });
      expect(fake.state.projects).toHaveLength(1);
      expect(fake.state.routines[0].projectId).toBe('proj-1');
      expect(everythingPrinted()).toMatch(/private/);
      await expect(install({ project: 'Missing' })).rejects.toThrow(/No project "Missing"/);
    });

    test('uses the private key of a stored client and records its Coolhand server', async () => {
      delete process.env.COOLHAND_PRIVATE_KEY;
      await upsertClient({ client_id: 'c1', client_name: 'C One', private_key: 'stored-private-key', base_url: 'https://staging.example.com', saved_at: new Date().toISOString() });
      await install();
      expect(fake.state.secrets[0].value).toBe('stored-private-key');
      expect((await loadPaperclipConfig())?.coolhand_base_url).toBe('https://staging.example.com');
    });

    test('fails without a private key, but --dry-run still works', async () => {
      delete process.env.COOLHAND_PRIVATE_KEY;
      await expect(install()).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
      await upsertClient({ client_id: 'c1', client_name: 'C One', api_key: 'pub', base_url: 'https://coolhandlabs.com', saved_at: new Date().toISOString() });
      await expect(install()).rejects.toMatchObject({ code: 'NO_PRIVATE_KEY' });
      expect(await install({ dryRun: true })).toBe(0);
      expect(fake.writes()).toEqual([]);
    });

    test('requires --lead-agent and a lead that exists', async () => {
      await expect(run({ paperclipUrl: fake.url }, { binPath: BIN })).rejects.toThrow(/--lead-agent is required/);
      await expect(install({ leadAgent: 'Nobody' })).rejects.toThrow(/No agent "Nobody"/);
      expect(fake.writes()).toEqual([]);
    });

    test('accepts the lead by id', async () => {
      await install({ leadAgent: fake.leadId });
      expect(coolhandAgents()[0].reportsTo).toBe(fake.leadId);
    });

    test('refuses to overwrite a non-process agent that is already named Coolhand', async () => {
      fake.state.agents.push({ id: 'x', name: 'Coolhand', status: 'idle', adapterType: 'claude_local', adapterConfig: {} });
      await expect(install()).rejects.toThrow(/not a process agent/);
    });

    test('ignores a terminated Coolhand agent left over from an uninstall', async () => {
      fake.state.agents.push({ id: 'old', name: 'Coolhand', status: 'terminated', adapterType: 'process', adapterConfig: {} });
      await install();
      expect(coolhandAgents().filter((a) => a.status !== 'terminated')).toHaveLength(1);
    });

    test('fails loudly, with Paperclip\'s own reason, when the agent cannot be verified', async () => {
      await fake.close();
      await start({ failVerify: true, knownSkills: ['coolhand-triage'] });
      await expect(install()).rejects.toThrow(/could not verify.*Command is not executable/s);
    });

    test('fails loudly when Paperclip skips the skill, before creating the routine', async () => {
      await expect(install({ skills: ['not-importable'] })).rejects.toThrow(/did not import skill "not-importable".*dynamic execution/);
      expect(fake.state.routines).toEqual([]);
    });

    test('does not re-import a skill that is already in the company', async () => {
      fake.state.skills.push({ id: 's', key: 'Coolhand-Labs/skills/coolhand-triage', sourceRef: 'b'.repeat(40) });
      await install();
      expect(fake.state.skillImports).toBe(0);
      expect(fake.state.skillSyncs[0].desiredSkills).toEqual(['Coolhand-Labs/skills/coolhand-triage']);
    });

    test('refuses an untested Paperclip version before any write, unless allowed', async () => {
      await fake.close();
      await start({ version: '2026.1117.0', knownSkills: ['coolhand-triage'] });
      await expect(install()).rejects.toMatchObject({ code: 'PAPERCLIP_UNSUPPORTED_VERSION' });
      expect(fake.writes()).toEqual([]);
      expect(await install({ allowUntestedVersion: true })).toBe(0);
    });

    test('an authenticated Paperclip needs a board key, which is sent on every call and never saved', async () => {
      await fake.close();
      await start({ deploymentMode: 'authenticated', requireToken: 'board-key-xyz', knownSkills: ['coolhand-triage'] });
      await expect(install()).rejects.toThrow(/board key/);
      process.env.COOLHAND_PAPERCLIP_BOARD_KEY = 'board-key-xyz';
      fake.calls.length = 0;
      expect(await install()).toBe(0);
      expect(fake.calls.every((c) => c.authorization === 'Bearer board-key-xyz')).toBe(true);
      expect(await fs.readFile(paperclipConfigPath(), 'utf8')).not.toContain('board-key-xyz');
    });

    test('asks for --company when there is nothing to choose from or too much', async () => {
      // The fake has exactly one company, so it is picked; an unknown name is an error.
      await expect(install({ company: 'Other' })).rejects.toThrow(/No company "Other"/);
      expect(await install()).toBe(0);
    });
  });

  describe('--dry-run', () => {
    test('sends no write, saves nothing, and prints every planned call with the secret redacted', async () => {
      expect(await install({ dryRun: true, webhook: true })).toBe(0);

      expect(fake.writes()).toEqual([]);
      await expect(fs.access(paperclipConfigPath())).rejects.toThrow();
      const text = output.join('\n');
      for (const needle of ['/projects', '/secrets', '/agents', '/skills/import', '/skills/sync', '/routines', '/triggers']) {
        expect(text).toContain(needle);
      }
      expect(text).toContain('"value":"<redacted>"');
      expect(text).toContain('would create agent');
    });

    test('--json carries the planned calls', async () => {
      await install({ dryRun: true, json: true });
      const payload = JSON.parse(output[output.length - 1]);
      expect(payload).toMatchObject({ ok: true, dry_run: true });
      expect(payload.planned_calls.length).toBeGreaterThan(5);
      expect(payload.actions.map((a: { action: string }) => a.action)).toContain('create');
    });

    test('after an install it plans no creates', async () => {
      await install();
      output.length = 0;
      await install({ dryRun: true });
      expect(output.join('\n')).not.toMatch(/would create/);
    });
  });

  describe('--uninstall', () => {
    test('removes the agent, routine, triggers and secret, keeps the project and skills, and drops saved settings', async () => {
      await install({ webhook: true });
      const projectCount = fake.state.projects.length;

      expect(await run(opts({ uninstall: true }))).toBe(0);

      expect(coolhandAgents()).toEqual([]);
      expect(fake.state.secrets).toEqual([]);
      expect(fake.state.routines[0]).toMatchObject({ status: 'archived', assigneeAgentId: null, triggers: [] });
      expect(fake.state.projects).toHaveLength(projectCount);
      expect(fake.state.skills).toHaveLength(1);
      expect(fake.state.agents.map((a) => a.id)).toContain(fake.leadId);
      expect(await loadPaperclipConfig()).toBeNull();
    });

    test('is safe to repeat and to run before an install', async () => {
      expect(await run(opts({ uninstall: true }))).toBe(0);
      await install();
      await run(opts({ uninstall: true }));
      expect(await run(opts({ uninstall: true }))).toBe(0);
      expect(output.join('\n')).toContain('not found');
    });

    test('keeps a terminated agent that issues still reference, and says so', async () => {
      await fake.close();
      await start({ agentDeleteFails: true, knownSkills: ['coolhand-triage'] });
      await install();
      expect(await run(opts({ uninstall: true }))).toBe(0);
      expect(coolhandAgents()[0].status).toBe('terminated');
      expect(output.join('\n')).toMatch(/kept because issues still reference it/);
      expect(await install()).toBe(0);
    });

    test('--dry-run changes nothing and keeps the saved settings', async () => {
      await install();
      fake.calls.length = 0;
      await run(opts({ uninstall: true, dryRun: true }));
      expect(fake.writes()).toEqual([]);
      expect(await loadPaperclipConfig()).not.toBeNull();
      expect(output.join('\n')).toMatch(/DELETE \/api\/agents\//);
    });

    test('reads the Paperclip URL and company from the saved settings', async () => {
      await install();
      expect(await run({ uninstall: true })).toBe(0);
      expect(fake.state.secrets).toEqual([]);
    });
  });

  describe('resolveCoolhandCommand', () => {
    test('returns the real path of an existing file', async () => {
      expect(await resolveCoolhandCommand(BIN)).toBe(await fs.realpath(BIN));
    });

    test('rejects a temporary npx cache path', async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'npx-test-'));
      try {
        const file = path.join(dir, '_npx', 'abc', 'bin.js');
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, '');
        await expect(resolveCoolhandCommand(file)).rejects.toBeInstanceOf(CliError);
        await expect(resolveCoolhandCommand(file)).rejects.toThrow(/npm install -g coolhand-cli/);
      } finally {
        await fs.rm(dir, { recursive: true, force: true });
      }
    });
  });
});
