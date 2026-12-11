import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { run, resolveCoolhandCommand } from '../../src/commands/paperclip-install.js';
import { upsertClient } from '../../src/config.js';
import { logger } from '../../src/logger.js';
import { deletePaperclipConfig, loadPaperclipConfig, paperclipConfigPath, savePaperclipConfig } from '../../src/paperclip/config.js';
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
      expect(await fs.readFile(paperclipConfigPath(), 'utf8')).not.toContain(PRIVATE_KEY);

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
      expect(fake.writes().map((c) => c.path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'ID'))).toEqual(['/api/secrets/ID/rotate', '/api/agents/ID/skills/sync']);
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

    test('asks to delete a saved settings file that is not usable', async () => {
      await install();
      const good = JSON.parse(await fs.readFile(paperclipConfigPath(), 'utf8'));
      await fs.writeFile(paperclipConfigPath(), JSON.stringify({ ...good, daily_cap: 0 }));
      await expect(install()).rejects.toThrow(/daily_cap must be a positive integer/);
      await fs.writeFile(paperclipConfigPath(), JSON.stringify({ version: 1 }));
      await expect(install()).rejects.toThrow(/not usable \(missing paperclip_url\).*Delete the file/);
      await fs.writeFile(paperclipConfigPath(), '{nope');
      await expect(install()).rejects.toThrow(/not usable \(not valid JSON/);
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

    test.each([
      ['a non-process agent', { adapterType: 'claude_local' }],
      ['a process agent this command did not create', { adapterType: 'process', metadata: { managed_by: 'someone-else' } }],
    ])('refuses to take over %s that is already named Coolhand', async (_label, extra) => {
      fake.state.agents.push({ id: 'x', name: 'Coolhand', status: 'idle', adapterConfig: {}, ...extra });
      await expect(install()).rejects.toThrow(/did not create/);
      expect(fake.writes()).toEqual([]);
    });

    test('treats an agent called coolhand in any case as a name clash', async () => {
      fake.state.agents.push({ id: 'x', name: 'COOLHAND', status: 'idle', adapterType: 'claude_local', adapterConfig: {} });
      await expect(install()).rejects.toThrow(/did not create/);
    });

    test('says to approve a pending agent instead of failing on Paperclip\'s frozen config', async () => {
      await install();
      coolhandAgents()[0].status = 'pending_approval';
      coolhandAgents()[0].adapterConfig.timeoutSec = 1;
      await expect(install()).rejects.toThrow(/waiting for board approval.*Approve it in Paperclip/s);
    });

    test('rejects the Coolhand agent as the lead, even after it was renamed', async () => {
      await install();
      await expect(install({ leadAgent: 'Coolhand' })).rejects.toThrow(/not the "Coolhand" agent itself/);
      coolhandAgents()[0].name = 'Optimization Sync';
      await expect(install({ leadAgent: 'Optimization Sync' })).rejects.toThrow(/not the "Coolhand" agent itself/);
    });

    test('a lead whose name merely starts with coolhand is fine, and a renamed agent is not renamed back by a drift fix', async () => {
      fake.state.agents.push({ id: 'l2', name: 'coolhand-lead', status: 'idle', adapterType: 'claude_local', adapterConfig: {} });
      await install({ leadAgent: 'l2' });
      const [agent] = coolhandAgents();
      agent.name = 'Optimization Sync';
      agent.adapterConfig.timeoutSec = 1;
      await install({ leadAgent: 'l2' });
      expect(agent.adapterConfig.timeoutSec).toBe(600);
      expect(agent.name).toBe('Optimization Sync');
    });

    test('warns about a paused routine or agent', async () => {
      await install();
      fake.state.routines[0].status = 'paused';
      coolhandAgents()[0].status = 'paused';
      output.length = 0;
      await install();
      expect(output.join('\n')).toMatch(/routine is paused/);
      expect(output.join('\n')).toMatch(/agent is paused/);
    });

    test('treats the same company reached through another URL as the same install', async () => {
      await install({ paperclipUrl: fake.url });
      output.length = 0;
      await install({ paperclipUrl: fake.url.replace('127.0.0.1', 'localhost') });
      expect(output.join('\n')).not.toMatch(/Saved settings pointed at another/);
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

    test('picks the only company, and asks for --company when there are several', async () => {
      await expect(install({ company: 'Nope' })).rejects.toThrow(/No company "Nope"/);
      expect(await install()).toBe(0);
      await fake.close();
      await start({ extraCompanies: 2, knownSkills: ['coolhand-triage'] });
      await expect(install()).rejects.toThrow(/Pass --company.*Other 0/s);
      expect(fake.writes()).toEqual([]);
      expect(await install({ company: 'Acme' })).toBe(0);
    });

    test('ignores saved ids that belong to another company or no longer exist', async () => {
      const saved = {
        version: 1 as const, paperclip_url: fake.url, company_id: 'old-company', project_id: 'old-project', lead_agent_id: 'l', agent_id: 'a',
        routine_id: 'r', secret_key: 'coolhand_private_key', coolhand_base_url: 'https://coolhandlabs.com', daily_cap: 3,
        parent_issue_cadence: 'weekly' as const, cli_version: '0', paperclip_version: '2026.1023.0', installed_at: 'then',
      };
      await savePaperclipConfig(saved);
      expect(await install()).toBe(0);
      expect(fake.state.projects.map((p) => p.name)).toEqual(['Coolhand optimizations']);
      expect(output.join('\n')).toMatch(/Saved settings pointed at another Paperclip company \(old-company\)/);

      await savePaperclipConfig({ ...saved, company_id: fake.companyId, project_id: 'gone' });
      expect(await install()).toBe(0);
      expect(fake.state.projects).toHaveLength(1);
    });

    test('a stuck agent is retried on a re-run once the problem is fixed', async () => {
      await fake.close();
      await start({ failVerify: true, knownSkills: ['coolhand-triage'] });
      await expect(install()).rejects.toThrow(/could not verify/);

      fake.behavior.failVerify = false;
      fake.calls.length = 0;
      expect(await install()).toBe(0);

      expect(fake.calls.some((c) => c.path.endsWith('/lifecycle/retry'))).toBe(true);
      expect(coolhandAgents()).toHaveLength(1);
      expect(fake.state.secrets).toHaveLength(1);
    });

    test('a stuck agent whose command was fixed is patched first and then retried, so the new command is the one checked', async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bin-test-'));
      const fixed = path.join(dir, 'coolhand.js');
      await fs.writeFile(fixed, '');
      try {
        fake.behavior.badCommand = await fs.realpath(BIN);
        await expect(install()).rejects.toThrow(/could not verify/);

        fake.calls.length = 0;
        expect(await run(opts(), { binPath: fixed })).toBe(0);

        const order = fake.writes().filter((c) => /\/agents\/[^/]+(\/lifecycle\/retry)?$/.test(c.path)).map((c) => c.method + (c.path.endsWith('retry') ? ' retry' : ''));
        expect(order).toEqual(['PATCH', 'POST retry']);
        expect(coolhandAgents()[0].adapterConfig.command).toBe(await fs.realpath(fixed));
      } finally {
        await fs.rm(dir, { recursive: true, force: true });
      }
    });

    test('finds its agent by the mark when someone renamed it, instead of creating a second one', async () => {
      await install();
      const [agent] = coolhandAgents();
      agent.name = 'Renamed by a person';
      await install();
      expect(fake.state.agents.filter((a) => a.metadata?.managed_by === 'coolhand-cli')).toHaveLength(1);
      expect(coolhandAgents()).toEqual([]);
    });

    test('warns when the schedule trigger was disabled in Paperclip', async () => {
      await install();
      fake.state.routines[0].triggers[0].enabled = false;
      output.length = 0;
      await install();
      expect(output.join('\n')).toMatch(/schedule trigger is disabled/);
    });

    test('fails when the command of an existing agent no longer runs, even though its config is unchanged', async () => {
      await install();
      fake.behavior.failVerify = true;
      await expect(install()).rejects.toThrow(/cannot run the "Coolhand" command.*Command is not executable/s);
    });

    test('puts the agent back on the routine when someone turned Paperclip\'s own heartbeat on', async () => {
      await install();
      coolhandAgents()[0].runtimeConfig = { heartbeat: { enabled: true } };
      fake.calls.length = 0;
      await install();
      expect(coolhandAgents()[0].runtimeConfig).toEqual({ heartbeat: { enabled: false } });
    });
  });

  describe('only touches the routine and secret it created', () => {
    const foreignSecret = (): Record<string, any> => ({ id: 'foreign-secret', status: 'active', key: 'coolhand_private_key', value: 'theirs', description: 'Another team\'s key' });
    const foreignRoutine = (): Record<string, any> => ({ id: 'foreign-routine', title: 'Coolhand optimization sync', description: 'Not ours', status: 'active', triggers: [{ id: 'foreign-trigger', kind: 'schedule', label: 'coolhand-daily', archived: false }] });
    /** What an install from before the mark existed left behind. */
    const stripMarks = (): void => {
      delete fake.state.secrets[0].description;
      delete fake.state.routines[0].description;
    };

    test('stamps both with the Managed-By line', async () => {
      await install();
      expect(fake.state.secrets[0].description).toMatch(/^Managed-By: coolhand-cli$/m);
      expect(fake.state.routines[0].description).toMatch(/^Managed-By: coolhand-cli$/m);
    });

    test('refuses a secret with its key that it did not create, before writing anything, and never rotates it', async () => {
      fake.state.secrets.push(foreignSecret() as any);
      await expect(install()).rejects.toThrow(/secret with the key "coolhand_private_key" already exists that this command did not create/);
      expect(fake.writes()).toEqual([]);
      expect(fake.state.secrets[0].value).toBe('theirs');
    });

    test('refuses a routine with its title that it did not create, before writing anything, and never edits it', async () => {
      fake.state.routines.push(foreignRoutine());
      await expect(install()).rejects.toThrow(/routine named "Coolhand optimization sync" already exists that this command did not create/);
      expect(fake.writes()).toEqual([]);
      expect(fake.state.routines[0]).toMatchObject({ id: 'foreign-routine', description: 'Not ours' });
      expect(fake.state.routines[0]).not.toHaveProperty('assigneeAgentId');
    });

    test('--adopt takes over the one foreign routine and secret, replaces the secret value, marks both, and the next install needs no flag', async () => {
      fake.state.secrets.push(foreignSecret() as any);
      fake.state.routines.push(foreignRoutine());

      expect(await install({ adopt: true })).toBe(0);

      expect(fake.state.secrets).toHaveLength(1);
      expect(fake.state.routines).toHaveLength(1);
      expect(fake.state.secrets[0]).toMatchObject({ id: 'foreign-secret', value: PRIVATE_KEY });
      expect(fake.state.secrets[0].description).toBe("Another team's key\n\nManaged-By: coolhand-cli");
      expect(fake.state.routines[0]).toMatchObject({ id: 'foreign-routine', assigneeAgentId: coolhandAgents()[0].id });
      expect(fake.state.routines[0].description).toBe('Not ours\n\nManaged-By: coolhand-cli');
      expect(output.join('\n')).toMatch(/adopted with --adopt/);
      expect((await loadPaperclipConfig())?.routine_id).toBe('foreign-routine');

      fake.calls.length = 0;
      expect(await install()).toBe(0);
      expect(fake.state.routines).toHaveLength(1);
      expect(fake.writes().some((c) => c.path === '/api/routines/foreign-routine')).toBe(false);
    });

    test('--adopt refuses when more than one routine or secret would match, and writes nothing', async () => {
      fake.state.routines.push(foreignRoutine(), { ...foreignRoutine(), id: 'foreign-routine-2' });
      await expect(install({ adopt: true })).rejects.toThrow(/2 routines .* --adopt cannot tell which one/);
      expect(fake.writes()).toEqual([]);

      fake.state.routines.length = 0;
      fake.state.secrets.push(foreignSecret() as any, { ...foreignSecret(), id: 'foreign-secret-2' } as any);
      await expect(install({ adopt: true })).rejects.toThrow(/2 secrets .* --adopt cannot tell which one/);
      expect(fake.writes()).toEqual([]);
    });

    test('the refusal names --adopt as the way through', async () => {
      fake.state.routines.push(foreignRoutine());
      await expect(install()).rejects.toThrow(/run install again with --adopt/);
    });

    test('keeps using its own routine when another one with the same title appears beside it', async () => {
      await install();
      const ours = fake.state.routines[0];
      fake.state.routines.unshift(foreignRoutine());
      fake.calls.length = 0;
      await install();
      expect(fake.state.routines).toHaveLength(2);
      expect(fake.writes().some((c) => c.path.includes('foreign-routine'))).toBe(false);
      expect((await loadPaperclipConfig())?.routine_id).toBe(ours.id);
    });

    test('upgrades an install made before the mark existed: adopts the routine and secret the saved settings and the agent point at, and says so', async () => {
      await install();
      const [routine] = fake.state.routines;
      const [secret] = fake.state.secrets;
      stripMarks();
      output.length = 0;
      fake.calls.length = 0;

      expect(await install()).toBe(0);

      expect(fake.state.routines).toHaveLength(1);
      expect(fake.state.secrets).toHaveLength(1);
      expect(fake.state.routines[0].id).toBe(routine.id);
      expect(fake.state.secrets[0].id).toBe(secret.id);
      expect(fake.writes().map((c) => c.path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'ID'))).toEqual(['/api/secrets/ID/rotate', '/api/secrets/ID', '/api/agents/ID/skills/sync', '/api/routines/ID']);
      // Stamped on the way, so the next run needs no special handling.
      expect(fake.state.secrets[0].description).toMatch(/^Managed-By: coolhand-cli$/m);
      expect(fake.state.routines[0].description).toMatch(/^Managed-By: coolhand-cli$/m);
      expect(output.join('\n')).toMatch(/adopted.*older version.*secret|secret.*adopted/s);
      expect(output.join('\n')).toMatch(/routine.*adopted/);
      expect((await loadPaperclipConfig())?.routine_id).toBe(routine.id);
    });

    test('does not adopt an unmarked routine or secret once nothing records it as the install\'s', async () => {
      await install();
      stripMarks();
      await savePaperclipConfig({ ...(await loadPaperclipConfig())!, routine_id: 'something-else' });
      fake.calls.length = 0;
      await expect(install()).rejects.toThrow(/routine named .* did not create/);
      expect(fake.writes()).toEqual([]);

      await deletePaperclipConfig();
      await expect(install()).rejects.toThrow(/did not create/);
      expect(fake.writes()).toEqual([]);

      // An unmarked secret the agent does not use is refused too.
      fake.state.routines[0].description = 'Managed-By: coolhand-cli';
      coolhandAgents()[0].adapterConfig.env.COOLHAND_PRIVATE_KEY.secretId = 'another-secret';
      await expect(install()).rejects.toThrow(/secret with the key .* did not create/);
      expect(fake.writes()).toEqual([]);
    });

    test('a look-alike carrying the mark does not displace the routine the saved settings record', async () => {
      await install();
      stripMarks();
      const recorded = fake.state.routines[0];
      fake.state.routines.unshift({ ...foreignRoutine(), description: 'Managed-By: coolhand-cli' });
      await install();
      expect((await loadPaperclipConfig())?.routine_id).toBe(recorded.id);
      expect(fake.state.routines.find((r) => r.id === 'foreign-routine')).toMatchObject({ status: 'active' });
      await run(opts({ uninstall: true }));
      expect(recorded).toMatchObject({ status: 'archived' });
      expect(fake.state.routines.find((r) => r.id === 'foreign-routine')).toMatchObject({ status: 'active' });
    });

    test('uninstall leaves a routine and secret it did not create alone, and says so', async () => {
      fake.state.routines.push(foreignRoutine());
      fake.state.secrets.push(foreignSecret() as any);
      expect(await run(opts({ uninstall: true }))).toBe(0);
      expect(fake.writes()).toEqual([]);
      expect(fake.state.routines[0]).toMatchObject({ status: 'active', triggers: [expect.objectContaining({ id: 'foreign-trigger' })] });
      expect(fake.state.secrets).toHaveLength(1);
      expect(output.join('\n')).toMatch(/routine named "Coolhand optimization sync" exists that this command did not create/);
      expect(output.join('\n')).toMatch(/secret with the key "coolhand_private_key" exists that this command did not create/);
    });

    test('uninstall archives only its own routine when another has the same title', async () => {
      await install();
      const ours = fake.state.routines[0];
      fake.state.routines.unshift(foreignRoutine());
      await run(opts({ uninstall: true }));
      expect(ours).toMatchObject({ status: 'archived', triggers: [] });
      expect(fake.state.routines[0]).toMatchObject({ id: 'foreign-routine', status: 'active', triggers: [expect.objectContaining({ id: 'foreign-trigger' })] });
      expect(fake.state.secrets).toEqual([]);
    });

    test('uninstall removes what an install from before the mark existed made, by the ids it recorded', async () => {
      await install();
      stripMarks();
      expect(await run(opts({ uninstall: true }))).toBe(0);
      expect(fake.state.secrets).toEqual([]);
      expect(fake.state.routines[0]).toMatchObject({ status: 'archived', triggers: [] });
      expect(output.join('\n')).toMatch(/older version/);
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

    test('says that install never attaches a workspace to the project, and sends no workspace call', async () => {
      await install();
      expect(output.join('\n')).toMatch(/never attaches a repository to the project "Coolhand optimizations".*workspace/);
      expect(fake.writes().filter((c) => /workspace/i.test(c.path))).toEqual([]);
      const created = fake.writes().filter((c) => c.method === 'POST' && /\/projects$/.test(c.path));
      expect(created.map((c) => Object.keys(c.body).sort())).toEqual([['description', 'name', 'visibility']]);
    });

    test('after an install it plans no creates', async () => {
      await install();
      output.length = 0;
      await install({ dryRun: true });
      expect(output.join('\n')).not.toMatch(/would create/);
    });
  });

  describe('--bind-key-to-lead', () => {
    const lead = (): Record<string, any> => fake.state.agents.find((a) => a.id === fake.leadId) as Record<string, any>;
    const leadPatches = (): Array<{ body: any }> => fake.writes().filter((c) => c.method === 'PATCH' && c.path === `/api/agents/${fake.leadId}`);
    const ref = (): Record<string, any> => ({ type: 'secret_ref', secretId: fake.state.secrets[0].id, version: 'latest' });

    beforeEach(() => {
      // As a person set it up: a working directory and two env values of their own (one plain, one a bare string).
      lead().adapterConfig = { cwd: '/work', env: { KEEP: { type: 'plain', value: 'keep-me' }, BARE: 'bare-me' } };
    });

    test('is off by default: the lead is left alone and a one-line reminder is printed', async () => {
      await install();
      expect(leadPatches()).toEqual([]);
      expect(lead().adapterConfig.env.COOLHAND_PRIVATE_KEY).toBeUndefined();
      const text = output.join('\n');
      expect(text).toMatch(/gave the lead agent "Eng Lead" no Coolhand key.*--bind-key-to-lead/);
      expect(text).not.toMatch(/will be able to read/);
    });

    test('the reminder does not suggest the flag to a lead whose adapter takes no environment', async () => {
      lead().adapterType = 'http';
      await install();
      expect(output.join('\n')).toMatch(/http adapter takes no environment variables.*another way/);
      expect(output.join('\n')).not.toMatch(/--bind-key-to-lead gives it/);
    });

    test('binds the same secret as COOLHAND_PRIVATE_KEY, keeps the lead\'s other settings, and prints a notice', async () => {
      await install({ bindKeyToLead: true });

      expect(fake.state.secrets).toHaveLength(1);
      expect(lead().adapterConfig).toEqual({ cwd: '/work', env: { KEEP: { type: 'plain', value: 'keep-me' }, BARE: 'bare-me', COOLHAND_PRIVATE_KEY: ref() } });
      expect(coolhandAgents()[0].adapterConfig.env.COOLHAND_PRIVATE_KEY).toEqual(ref());
      const text = everythingPrinted();
      expect(text).toMatch(/lead agent "Eng Lead" will be able to read the Coolhand private key.*can read everything for this client/);
      expect(text).not.toMatch(/no Coolhand key/);
      expect(text).not.toContain(PRIVATE_KEY);
      expect(JSON.stringify(fake.state.agents)).not.toContain(PRIVATE_KEY);
    });

    test('a second run changes nothing on the lead', async () => {
      await install({ bindKeyToLead: true });
      const before = JSON.stringify(lead());
      fake.calls.length = 0;
      output.length = 0;

      await install({ bindKeyToLead: true });

      expect(leadPatches()).toEqual([]);
      expect(JSON.stringify(lead())).toBe(before);
      expect(output.join('\n')).toMatch(/unchanged binding "COOLHAND_PRIVATE_KEY on lead agent Eng Lead"/);
    });

    test('a later run without the flag removes the binding and keeps the lead\'s other env', async () => {
      await install({ bindKeyToLead: true });
      output.length = 0;

      await install();

      expect(lead().adapterConfig).toEqual({ cwd: '/work', env: { KEEP: { type: 'plain', value: 'keep-me' }, BARE: 'bare-me' } });
      expect(output.join('\n')).toMatch(/removed binding/);
    });

    test('moves the binding when another agent becomes the lead', async () => {
      fake.state.agents.push({ id: 'other-lead', name: 'Other Lead', status: 'idle', adapterType: 'codex_local', lifecycleState: 'ready', adapterConfig: { env: { THEIRS: 'x' } } });
      await install({ bindKeyToLead: true });
      expect(lead().adapterConfig.env.COOLHAND_PRIVATE_KEY).toEqual(ref());

      await install({ bindKeyToLead: true, leadAgent: 'Other Lead' });

      expect(lead().adapterConfig.env).toEqual({ KEEP: { type: 'plain', value: 'keep-me' }, BARE: 'bare-me' });
      expect(fake.state.agents.find((a) => a.id === 'other-lead')?.adapterConfig.env).toEqual({ THEIRS: 'x', COOLHAND_PRIVATE_KEY: ref() });
    });

    test('does not undo an edit made to the lead while install was working', async () => {
      const original = global.fetch;
      let edited = false;
      jest.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
        // The skill sync runs between the agent list and the binding: someone adds a variable to the lead then.
        if (!edited && init?.method === 'POST' && String(input).endsWith('/skills/sync')) {
          edited = true;
          lead().adapterConfig.env.ADDED_LATE = 'late';
        }
        return original(input, init);
      });
      await install({ bindKeyToLead: true });
      expect(Object.keys(lead().adapterConfig.env).sort()).toEqual(['ADDED_LATE', 'BARE', 'COOLHAND_PRIVATE_KEY', 'KEEP']);
    });

    test('a binding to this secret pinned to a version is brought back to latest, and removed on uninstall', async () => {
      await install();
      lead().adapterConfig.env.COOLHAND_PRIVATE_KEY = { ...ref(), version: 1 };
      output.length = 0;
      await install({ bindKeyToLead: true });
      expect(lead().adapterConfig.env.COOLHAND_PRIVATE_KEY).toEqual(ref());
      expect(output.join('\n')).toMatch(/updated binding/);
      lead().adapterConfig.env.COOLHAND_PRIVATE_KEY = { ...ref(), version: 1 };

      await run(opts({ uninstall: true }));

      expect(lead().adapterConfig.env.COOLHAND_PRIVATE_KEY).toBeUndefined();
    });

    test('is refused, before anything is written, for a lead waiting for approval', async () => {
      lead().status = 'pending_approval';
      await expect(install({ bindKeyToLead: true })).rejects.toThrow(/waiting for board approval/);
      expect(fake.writes()).toEqual([]);
    });

    test('--uninstall finds the binding without the saved settings', async () => {
      await install({ bindKeyToLead: true });
      await fs.rm(paperclipConfigPath());

      await run(opts({ uninstall: true }));

      expect(lead().adapterConfig.env.COOLHAND_PRIVATE_KEY).toBeUndefined();
    });

    test('leaves a COOLHAND_PRIVATE_KEY the lead already has of its own, and says so', async () => {
      lead().adapterConfig.env.COOLHAND_PRIVATE_KEY = { type: 'plain', value: 'their-own' };
      await install({ bindKeyToLead: true });
      await install();

      expect(leadPatches()).toEqual([]);
      expect(lead().adapterConfig.env.COOLHAND_PRIVATE_KEY).toEqual({ type: 'plain', value: 'their-own' });
      expect(output.join('\n')).toMatch(/already has its own COOLHAND_PRIVATE_KEY setting; it was left unchanged/);
      expect(output.join('\n')).not.toMatch(/will be able to read/);
    });

    test('is refused, before anything is written, for a lead whose adapter takes no environment', async () => {
      lead().adapterType = 'http';
      await expect(install({ bindKeyToLead: true })).rejects.toMatchObject({ code: 'INVALID_ARGS', message: expect.stringMatching(/http adapter, which takes no environment/) });
      expect(fake.writes()).toEqual([]);
    });

    test('fails loudly when Paperclip does not keep the binding', async () => {
      const original = global.fetch;
      jest.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
        const res = await original(input, init);
        return init?.method === 'PATCH' && String(input).endsWith(`/api/agents/${fake.leadId}`)
          ? new Response(JSON.stringify({ adapterConfig: { env: {} } }), { status: 200 })
          : res;
      });
      await expect(install({ bindKeyToLead: true })).rejects.toThrow(/did not keep the COOLHAND_PRIVATE_KEY binding/);
    });

    test('--dry-run shows the binding and the local settings write, and changes nothing', async () => {
      expect(await install({ bindKeyToLead: true, dryRun: true })).toBe(0);

      expect(fake.writes()).toEqual([]);
      await expect(fs.access(paperclipConfigPath())).rejects.toThrow();
      const text = output.join('\n');
      expect(text).toMatch(/would create binding "COOLHAND_PRIVATE_KEY on lead agent Eng Lead"/);
      expect(text).toContain(`PATCH /api/agents/${fake.leadId}`);
      expect(text).toContain(`would create file "${paperclipConfigPath()}"`);
      expect(text).toMatch(/will be able to read/);
      expect(text).not.toContain(PRIVATE_KEY);
    });

    test('--dry-run without the flag shows no binding but still lists the local settings write', async () => {
      await install({ dryRun: true });
      const text = output.join('\n');
      expect(text).not.toMatch(/binding/);
      expect(text).toContain(`would create file "${paperclipConfigPath()}"`);
      await install();
      output.length = 0;
      await install({ dryRun: true });
      expect(output.join('\n')).toContain(`would update file "${paperclipConfigPath()}"`);
    });

    test('--uninstall removes the binding (and only that) from the lead', async () => {
      await install({ bindKeyToLead: true });

      await run(opts({ uninstall: true }));

      expect(lead().adapterConfig).toEqual({ cwd: '/work', env: { KEEP: { type: 'plain', value: 'keep-me' }, BARE: 'bare-me' } });
      expect(fake.state.secrets).toEqual([]);
    });

    test('--uninstall leaves the lead alone when its key was never bound, or is its own', async () => {
      lead().adapterConfig.env.COOLHAND_PRIVATE_KEY = { type: 'plain', value: 'their-own' };
      await install();
      fake.calls.length = 0;

      await run(opts({ uninstall: true }));

      expect(leadPatches()).toEqual([]);
      expect(lead().adapterConfig.env.COOLHAND_PRIVATE_KEY).toEqual({ type: 'plain', value: 'their-own' });
    });

    test('--uninstall --dry-run lists the unbinding and the removal of the local settings', async () => {
      await install({ bindKeyToLead: true });
      output.length = 0;

      await run(opts({ uninstall: true, dryRun: true }));

      const text = output.join('\n');
      expect(text).toMatch(/would remove binding/);
      expect(text).toContain(`would remove file "${paperclipConfigPath()}"`);
      expect(lead().adapterConfig.env.COOLHAND_PRIVATE_KEY).toEqual(ref());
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
      expect(output.join('\n')).toMatch(/Removed .*paperclip\.json/);
    });

    test('finds the agent by its mark when it was renamed', async () => {
      await install();
      coolhandAgents()[0].name = 'Renamed by a person';
      await run(opts({ uninstall: true }));
      expect(fake.state.agents.filter((a) => a.metadata?.managed_by === 'coolhand-cli')).toEqual([]);
    });

    test('is safe to repeat and to run before an install', async () => {
      expect(await run(opts({ uninstall: true }))).toBe(0);
      await install();
      await run(opts({ uninstall: true }));
      expect(await run(opts({ uninstall: true }))).toBe(0);
      expect(output.join('\n')).toContain('not found');
    });

    test('keeps a terminated agent that Paperclip would not delete, and says so', async () => {
      await fake.close();
      await start({ agentDeleteFails: true, knownSkills: ['coolhand-triage'] });
      await install();
      expect(await run(opts({ uninstall: true }))).toBe(0);
      expect(coolhandAgents()[0].status).toBe('terminated');
      expect(output.join('\n')).toMatch(/would not delete it \(see https:\/\/github\.com\/Coolhand-Labs\/coolhand-cli\/blob\/main\/docs\/paperclip\.md#uninstall/);
      expect(output.join('\n')).toMatch(/Could not delete the terminated agent/);
      expect(await loadPaperclipConfig()).toBeNull();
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

    test('leaves an agent named Coolhand alone when this command did not create it', async () => {
      fake.state.agents.push({ id: 'mine', name: 'Coolhand', status: 'idle', adapterType: 'claude_local', adapterConfig: {} });
      expect(await run(opts({ uninstall: true }))).toBe(0);
      expect(fake.state.agents.map((a) => a.id)).toContain('mine');
      expect(fake.writes().some((c) => c.path.includes('/agents/'))).toBe(false);
      expect(output.join('\n')).toMatch(/did not create; it was left alone/);
    });

    test('keeps the saved settings when it removes a different company\'s install', async () => {
      await install();
      await run({ paperclipUrl: fake.url, company: 'Acme', uninstall: true });
      expect(await loadPaperclipConfig()).toBeNull();
      await install();
      await savePaperclipConfig({ ...(await loadPaperclipConfig())!, company_id: 'some-other-company' });
      output.length = 0;
      await run({ paperclipUrl: fake.url, company: 'Acme', uninstall: true });
      expect(await loadPaperclipConfig()).not.toBeNull();
      expect(output.join('\n')).toMatch(/Kept .*paperclip\.json/);
    });

    test('reads the Paperclip URL and company from the saved settings', async () => {
      await install();
      expect(await run({ uninstall: true })).toBe(0);
      expect(fake.state.secrets).toEqual([]);
    });
  });

  describe('resolveCoolhandCommand', () => {
    test.each(['_npx', 'dlx', 'dlx-abc123'])('rejects a temporary %s path', async (segment) => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dlx-test-'));
      try {
        const file = path.join(dir, segment, 'abc', 'bin.js');
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, '');
        await expect(resolveCoolhandCommand(file)).rejects.toThrow(/npm install -g coolhand-cli/);
      } finally {
        await fs.rm(dir, { recursive: true, force: true });
      }
    });

    test('returns the real path of an existing file', async () => {
      expect(await resolveCoolhandCommand(BIN)).toBe(await fs.realpath(BIN));
    });
  });
});
