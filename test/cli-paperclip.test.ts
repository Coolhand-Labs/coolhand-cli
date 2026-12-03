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
import { run } from '../src/cli.js';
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
      '--webhook', '--dry-run', '--allow-untested-version', '--json',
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
      expect(await run(['paperclip', 'install', '--uninstall', '--project', 'X', '--webhook', '--client-id', 'c1'])).toBe(1);
    } finally {
      spy.mockRestore();
    }
    expect(errors.join('')).toMatch(/--client-id, --project, --webhook have no effect with --uninstall/);
    expect(runPaperclipInstall).not.toHaveBeenCalled();
  });

  test('an unknown subcommand is rejected', async () => {
    expect(await run(['paperclip', 'frobnicate'])).toBe(1);
    expect(await run(['paperclip'])).toBe(1);
    expect(runPaperclipInstall).not.toHaveBeenCalled();
  });
});
