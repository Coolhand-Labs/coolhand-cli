import { openBrowser } from '../../src/auth/open-browser.js';
import { EventEmitter } from 'events';

function makeFakeChild(): EventEmitter & { unref: jest.Mock } {
  const child = new EventEmitter() as EventEmitter & { unref: jest.Mock };
  child.unref = jest.fn();
  return child;
}

describe('openBrowser', () => {
  test('uses `open` on darwin and passes URL as single argv', async () => {
    const spawnFn = jest.fn().mockReturnValue(makeFakeChild());
    await openBrowser('https://example.com/path?x=1', {
      platform: 'darwin',
      spawnFn: spawnFn as unknown as typeof import('child_process').spawn,
    });
    expect(spawnFn).toHaveBeenCalledTimes(1);
    const [cmd, args] = spawnFn.mock.calls[0];
    expect(cmd).toBe('open');
    expect(args).toEqual(['https://example.com/path?x=1']);
  });

  test('uses `xdg-open` on linux', async () => {
    const spawnFn = jest.fn().mockReturnValue(makeFakeChild());
    await openBrowser('https://example.com', {
      platform: 'linux',
      spawnFn: spawnFn as unknown as typeof import('child_process').spawn,
    });
    expect(spawnFn.mock.calls[0][0]).toBe('xdg-open');
  });

  describe('win32', () => {
    const originalSystemRoot = process.env['SystemRoot'];
    beforeEach(() => {
      process.env['SystemRoot'] = 'C:\\Windows';
    });
    afterEach(() => {
      if (originalSystemRoot === undefined) {
        delete process.env['SystemRoot'];
      } else {
        process.env['SystemRoot'] = originalSystemRoot;
      }
    });

    async function openOnWindows(url: string) {
      const spawnFn = jest.fn().mockReturnValue(makeFakeChild());
      await openBrowser(url, {
        platform: 'win32',
        spawnFn: spawnFn as unknown as typeof import('child_process').spawn,
      });
      return spawnFn;
    }

    test('spawns rundll32 url.dll,FileProtocolHandler directly with the URL as its own argv entry, no shell', async () => {
      const spawnFn = await openOnWindows('https://example.com/path?x=1');
      expect(spawnFn).toHaveBeenCalledTimes(1);
      const [cmd, args, opts] = spawnFn.mock.calls[0];
      expect(cmd).toBe('C:\\Windows\\System32\\rundll32.exe');
      expect(args).toEqual(['url.dll,FileProtocolHandler', 'https://example.com/path?x=1']);
      // No cmd.exe, no /c, and no verbatim argument string for a shell to re-parse.
      expect(cmd).not.toMatch(/cmd/i);
      expect(opts.windowsVerbatimArguments).toBeUndefined();
      expect(opts.shell).toBeUndefined();
    });

    test('passes the percent-encoded auth URL unchanged (no %% doubling, no % escaping)', async () => {
      const authUrl =
        'https://coolhandlabs.com/cli/auth?redirect_uri=http%3A%2F%2F127.0.0.1%3A1234%2Fcallback&state=abc123&scope=private';
      const spawnFn = await openOnWindows(authUrl);
      const [, args] = spawnFn.mock.calls[0];
      expect(args[1]).toBe(authUrl);
      expect(args[1]).not.toContain('%%');
      expect(args[1]).toContain('redirect_uri=http%3A%2F%2F127.0.0.1%3A1234%2Fcallback&state=');
    });

    test('does not alter a literal %VAR% sequence in the URL', async () => {
      const spawnFn = await openOnWindows('https://example.com/?q=%PATH%');
      expect(spawnFn.mock.calls[0][1][1]).toBe('https://example.com/?q=%PATH%');
    });

    test('keeps cmd metacharacters in a --base-url-derived URL inside a single argv entry', async () => {
      const spawnFn = await openOnWindows('https://ok.example.com/a?b=1&c=2^3|4');
      const [cmd, args] = spawnFn.mock.calls[0];
      expect(cmd).toMatch(/rundll32\.exe$/);
      expect(args).toEqual(['url.dll,FileProtocolHandler', 'https://ok.example.com/a?b=1&c=2^3|4']);
    });

    test('percent-encodes spaces and quotes (URL normalisation) so the argument cannot be split or re-quoted', async () => {
      const spawnFn = await openOnWindows('https://example.com/a b?x="1"');
      const arg = spawnFn.mock.calls[0][1][1] as string;
      expect(arg).toBe('https://example.com/a%20b?x=%221%22');
      expect(arg).not.toMatch(/[\s"]/);
    });

    test.each([
      ['a local file path', 'C:\\Windows\\System32\\calc.exe'],
      ['a file: URL', 'file:///C:/Windows/System32/calc.exe'],
      ['a custom-protocol URL', 'ms-msdt:/id+PCWDiagnostic'],
      ['a javascript: URL', 'javascript:alert(1)'],
      ['an empty string', ''],
      ['a flag-like value', '-h'],
    ])('refuses to spawn for %s', async (_name, url) => {
      const spawnFn = await openOnWindows(url);
      expect(spawnFn).not.toHaveBeenCalled();
    });

    test('falls back to C:\\Windows when SystemRoot is unset', async () => {
      delete process.env['SystemRoot'];
      const spawnFn = await openOnWindows('https://example.com');
      expect(spawnFn.mock.calls[0][0]).toBe('C:\\Windows\\System32\\rundll32.exe');
    });
  });

  test('does not throw if spawn emits an error', async () => {
    const child = makeFakeChild();
    const spawnFn = jest.fn().mockReturnValue(child);
    const p = openBrowser('https://example.com', {
      platform: 'darwin',
      spawnFn: spawnFn as unknown as typeof import('child_process').spawn,
    });
    child.emit('error', new Error('command not found'));
    await expect(p).resolves.toBeUndefined();
  });

  test('does not throw if spawn itself throws', async () => {
    const spawnFn = jest.fn().mockImplementation(() => {
      throw new Error('ENOENT');
    });
    await expect(
      openBrowser('https://example.com', {
        platform: 'darwin',
        spawnFn: spawnFn as unknown as typeof import('child_process').spawn,
      })
    ).resolves.toBeUndefined();
  });
});
