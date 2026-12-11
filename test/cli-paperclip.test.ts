jest.mock('../src/proxy/proxy.js', () => ({
  startProxy: jest.fn(),
}));
jest.mock('../src/proxy/certs.js', () => ({
  getOrCreateCA: jest.fn(),
  getCertPath: jest.fn(),
}));
jest.mock('../src/commands/claude.js', () => ({
  run: jest.fn(),
}));
jest.mock('../src/commands/monitor.js', () => ({
  run: jest.fn(),
}));
jest.mock('../src/commands/paperclip-install.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/paperclip-heartbeat.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
import { run } from '../src/cli.js';
import { run as runPaperclipHeartbeat } from '../src/commands/paperclip-heartbeat.js';
import { run as runPaperclipInstall } from '../src/commands/paperclip-install.js';

describe('coolhand paperclip install flags', () => {
  beforeEach(() => {
    (runPaperclipInstall as jest.Mock).mockClear();
  });

  test('maps every flag to the install options', async () => {
    const code = await run([
      'paperclip', 'install',
      '--paperclip-url', 'http://127.0.0.1:3100',
      '--company', 'Acme',
      '--project', 'Platform',
      '--lead-agent', 'Eng Lead',
      '--daily-cap', '5',
      '--skill', 'one', '--skill', 'two',
      '--webhook', '--bind-key-to-lead', '--dry-run', '--allow-untested-version', '--json',
      '--client-id', 'c1',
    ]);
    expect(code).toBe(0);
    expect(runPaperclipInstall).toHaveBeenCalledWith({
      paperclipUrl: 'http://127.0.0.1:3100',
      company: 'Acme',
      project: 'Platform',
      leadAgent: 'Eng Lead',
      dailyCap: 5,
      skills: ['one', 'two'],
      webhook: true,
      bindKeyToLead: true,
      dryRun: true,
      allowUntestedVersion: true,
      json: true,
      clientId: 'c1',
    });
  });

  test('--uninstall is a boolean flag and does not swallow the next argument', async () => {
    await run(['paperclip', 'install', '--uninstall', '--company', 'Acme']);
    expect(runPaperclipInstall).toHaveBeenCalledWith({ uninstall: true, company: 'Acme' });
  });

  test('a bad --daily-cap is rejected before the command runs', async () => {
    expect(await run(['paperclip', 'install', '--daily-cap', 'abc'])).toBe(1);
    expect(runPaperclipInstall).not.toHaveBeenCalled();
  });

  test('a value flag with no value is rejected', async () => {
    expect(await run(['paperclip', 'install', '--lead-agent'])).toBe(1);
    expect(runPaperclipInstall).not.toHaveBeenCalled();
  });

  test('a value flag given twice is rejected with a clear message', async () => {
    expect(await run(['paperclip', 'install', '--project', 'A', '--project', 'B'])).toBe(1);
    expect(runPaperclipInstall).not.toHaveBeenCalled();
  });

  test('a --skill that is not a plain skill name is rejected', async () => {
    expect(await run(['paperclip', 'install', '--skill', '../x'])).toBe(1);
    expect(await run(['paperclip', 'install', '--skill', 'a/b'])).toBe(1);
    expect(runPaperclipInstall).not.toHaveBeenCalled();
  });

  test('install-only flags are rejected together with --uninstall', async () => {
    const errors: string[] = [];
    const spy = jest.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => { errors.push(String(chunk)); return true; });
    try {
      expect(await run(['paperclip', 'install', '--uninstall', '--project', 'X', '--webhook', '--client-id', 'c1', '--bind-key-to-lead'])).toBe(1);
    } finally {
      spy.mockRestore();
    }
    expect(errors.join('')).toMatch(/--client-id, --project, --webhook, --bind-key-to-lead have no effect with --uninstall/);
    expect(runPaperclipInstall).not.toHaveBeenCalled();
  });

  test('--adopt is passed to install, and rejected together with --uninstall', async () => {
    expect(await run(['paperclip', 'install', '--lead-agent', 'CEO', '--adopt'])).toBe(0);
    expect(runPaperclipInstall).toHaveBeenCalledWith(expect.objectContaining({ adopt: true }));

    (runPaperclipInstall as jest.Mock).mockClear();
    const errors: string[] = [];
    const spy = jest.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => { errors.push(String(chunk)); return true; });
    try {
      expect(await run(['paperclip', 'install', '--uninstall', '--adopt'])).toBe(1);
    } finally {
      spy.mockRestore();
    }
    expect(errors.join('')).toMatch(/--adopt has no effect with --uninstall/);
    expect(runPaperclipInstall).not.toHaveBeenCalled();
  });

  test.each(['--dry-run=true', '--dry-run=1', '--dry-run=false', '--uninstall=yes'])(
    '%s is rejected before any request is made',
    async (flag) => {
      const errors: string[] = [];
      const spy = jest.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => { errors.push(String(chunk)); return true; });
      try {
        expect(await run(['paperclip', 'install', '--lead-agent', 'CEO', flag])).toBe(1);
      } finally {
        spy.mockRestore();
      }
      expect(errors.join('')).toMatch(/takes no value.*\[INVALID_ARGS\]/);
      expect(runPaperclipInstall).not.toHaveBeenCalled();
    }
  );

  test('a boolean-flag value error is JSON when --json is given', async () => {
    const out: string[] = [];
    const spy = jest.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => { out.push(String(chunk)); return true; });
    try {
      expect(await run(['paperclip', 'install', '--json', '--dry-run=true'])).toBe(1);
    } finally {
      spy.mockRestore();
    }
    expect(JSON.parse(out.join(''))).toMatchObject({ ok: false, error: 'INVALID_ARGS' });
    expect(runPaperclipInstall).not.toHaveBeenCalled();
  });

  test('an unknown flag such as a --dryrun typo is rejected instead of running a real install', async () => {
    const errors: string[] = [];
    const spy = jest.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => { errors.push(String(chunk)); return true; });
    try {
      expect(await run(['paperclip', 'install', '--lead-agent', 'CEO', '--dryrun'])).toBe(1);
    } finally {
      spy.mockRestore();
    }
    expect(errors.join('')).toMatch(/does not take --dryrun/);
    expect(runPaperclipInstall).not.toHaveBeenCalled();
  });

  test('value flags still accept --flag=value', async () => {
    expect(await run(['paperclip', 'install', '--lead-agent=CEO', '--company=Acme'])).toBe(0);
    expect(runPaperclipInstall).toHaveBeenCalledWith({ leadAgent: 'CEO', company: 'Acme' });
  });

  test('an unknown subcommand is rejected', async () => {
    expect(await run(['paperclip', 'frobnicate'])).toBe(1);
    expect(await run(['paperclip'])).toBe(1);
    expect(runPaperclipInstall).not.toHaveBeenCalled();
  });
});

describe('coolhand paperclip heartbeat flags', () => {
  beforeEach(() => {
    (runPaperclipHeartbeat as jest.Mock).mockClear();
  });

  test('maps its flags to the heartbeat options', async () => {
    expect(await run(['paperclip', 'heartbeat'])).toBe(0);
    expect(runPaperclipHeartbeat).toHaveBeenLastCalledWith({});
    expect(await run(['paperclip', 'heartbeat', '--dry-run', '--json', '--allow-untested-version', '--client-id', 'c1'])).toBe(0);
    expect(runPaperclipHeartbeat).toHaveBeenLastCalledWith({ dryRun: true, json: true, allowUntestedVersion: true, clientId: 'c1' });
  });

  test('rejects install-only flags instead of ignoring them', async () => {
    const errors: string[] = [];
    const spy = jest.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => { errors.push(String(chunk)); return true; });
    try {
      expect(await run(['paperclip', 'heartbeat', '--daily-cap', '5'])).toBe(1);
    } finally {
      spy.mockRestore();
    }
    expect(errors.join('')).toMatch(/does not take --daily-cap/);
    expect(runPaperclipHeartbeat).not.toHaveBeenCalled();
  });

  test.each(['--dry-run=true', '--dry-run=1', '--dry-run=false', '--uninstall=yes'])(
    '%s is rejected before any request is made',
    async (flag) => {
      expect(await run(['paperclip', 'heartbeat', flag])).toBe(1);
      expect(runPaperclipHeartbeat).not.toHaveBeenCalled();
    }
  );

  test('takes no positional arguments', async () => {
    expect(await run(['paperclip', 'heartbeat', 'now'])).toBe(1);
    expect(runPaperclipHeartbeat).not.toHaveBeenCalled();
  });

  test('--client-id needs a value', async () => {
    expect(await run(['paperclip', 'heartbeat', '--client-id'])).toBe(1);
    expect(runPaperclipHeartbeat).not.toHaveBeenCalled();
  });
});
