import { escapeForCmdExe, resolveWrapSpawn } from '../src/win-spawn.js';

// Simulates how cmd.exe expands a *command line* (not a batch file) for the one construct we emit:
// `%cd:~,%` is the built-in `cd` variable with a zero-length substring, i.e. the empty string.
// This models the documented behaviour that the escape relies on; it does not prove cmd.exe does
// it (that needs a real Windows run — see the Rust test cited in src/win-spawn.ts).
function modelCmdExpansion(s: string): string {
  return s.split('%cd:~,%').join('');
}

describe('escapeForCmdExe', () => {
  test('leaves strings without special characters untouched', () => {
    expect(escapeForCmdExe('hello world')).toBe('hello world');
  });

  test('replaces a lone % with %%cd:~,% (not %%, which is only an escape in batch files)', () => {
    expect(escapeForCmdExe('50% off')).toBe('50%%cd:~,% off');
    expect(escapeForCmdExe('%')).toBe('%%cd:~,%');
  });

  test('breaks up %VAR% so no variable reference survives', () => {
    expect(escapeForCmdExe('%PATH%')).toBe('%%cd:~,%PATH%%cd:~,%');
  });

  test('handles the Rust test-suite inputs', () => {
    expect(escapeForCmdExe('%hello')).toBe('%%cd:~,%hello');
    expect(escapeForCmdExe('%%cd:~,%')).toBe('%%cd:~,%%%cd:~,%cd:~,%%cd:~,%');
    expect(escapeForCmdExe('%PATH%PATH%')).toBe('%%cd:~,%PATH%%cd:~,%PATH%%cd:~,%');
  });

  test('never emits a bare %% pair that is not followed by the empty-substring marker', () => {
    for (const input of ['%', '%%', '%%%', 'a%b%c', '%PATH%', '%%PATH%%', '%1', '%*']) {
      const out = escapeForCmdExe(input);
      // Every % in the output is part of a `%%cd:~,%` group.
      expect(out.replace(/%%cd:~,%/g, '')).not.toContain('%');
    }
  });

  test('under the modelled expansion the original text is recovered exactly', () => {
    for (const input of ['50% off', '%PATH%', '%%', 'a%b%c', '%1 %* %~dp0', '100%']) {
      expect(modelCmdExpansion(escapeForCmdExe(input))).toBe(input);
    }
  });

  test('keeps a percent-encoded URL intact under the modelled expansion', () => {
    const url = 'https://coolhandlabs.com/cli/auth?redirect_uri=http%3A%2F%2F127.0.0.1%3A1234%2Fcallback&state=abc';
    const escaped = escapeForCmdExe(url);
    expect(escaped).not.toBe(url);
    expect(escaped).toContain('http%%cd:~,%3A%%cd:~,%2F%%cd:~,%2F127.0.0.1');
    expect(modelCmdExpansion(escaped)).toBe(url);
  });

  test('still doubles trailing backslashes and embedded quotes', () => {
    expect(escapeForCmdExe('C:\\path\\')).toBe('C:\\path\\\\');
    expect(escapeForCmdExe('a"b')).toBe('a""b');
    expect(escapeForCmdExe('50%\\')).toBe('50%%cd:~,%\\\\');
  });

  test('the % replacement text itself contains nothing that needs quoting', () => {
    expect(escapeForCmdExe('%')).not.toMatch(/["\\]/);
  });
});

describe('resolveWrapSpawn on win32', () => {
  test('passes argv through untouched on non-Windows platforms, including %', () => {
    expect(resolveWrapSpawn('claude', ['50% off', '%PATH%'], 'linux')).toEqual({
      cmd: 'claude',
      spawnArgs: ['50% off', '%PATH%'],
    });
  });

  test('invokes cmd.exe with extensions on, delayed expansion off, /d /s /c and verbatim arguments', () => {
    const result = resolveWrapSpawn('claude', ['--resume', 'foo'], 'win32');
    expect(result.cmd).toMatch(/cmd\.exe/i);
    expect(result.windowsVerbatimArguments).toBe(true);
    expect(result.spawnArgs.slice(0, 5)).toEqual(['/e:ON', '/v:OFF', '/d', '/s', '/c']);
    expect(result.spawnArgs).toHaveLength(6);
  });

  test('wraps the whole command line in one outer quote pair so /s strips that pair and not the first and last arg quotes', () => {
    const line = resolveWrapSpawn('claude', ['--resume', 'foo'], 'win32').spawnArgs[5];
    expect(line).toBe('""claude" "--resume" "foo""');
    // What cmd.exe sees after /s strips the first and last quote:
    expect(line.slice(1, -1)).toBe('"claude" "--resume" "foo"');
  });

  test('a prompt with a percent sign reaches cmd.exe in neutralised form', () => {
    const line = resolveWrapSpawn('claude', ['-p', '50% off'], 'win32').spawnArgs[5];
    expect(line).toBe('""claude" "-p" "50%%cd:~,% off""');
  });

  test('%PATH% in an argument is not left as an expandable reference', () => {
    const line = resolveWrapSpawn('claude', ['%PATH%'], 'win32').spawnArgs[5];
    expect(line).toContain('"%%cd:~,%PATH%%cd:~,%"');
    // Removing the empty-expanding groups must leave no % behind except the literal ones.
    expect(modelCmdExpansion(line)).toBe('""claude" "%PATH%""');
  });

  test('neutralises % in the command name too', () => {
    const line = resolveWrapSpawn('a%b', [], 'win32').spawnArgs[5];
    expect(line).toBe('""a%%cd:~,%b""');
  });
});
