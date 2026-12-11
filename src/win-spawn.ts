/**
 * On Windows, .cmd shims cannot be spawned without a shell. Rather than using
 * shell:true (which forwards args as an unquoted string to cmd.exe, enabling
 * metacharacter injection), we invoke cmd.exe directly with the command and each
 * arg double-quoted and windowsVerbatimArguments:true so Node does not re-quote them.
 *
 * The command line is `cmd.exe /e:ON /v:OFF /d /s /c "<line>"`, where <line> is the
 * quoted command and args. The extra outer pair of quotes is required: with /s, cmd.exe
 * strips the first and last quote of the string after /c (Microsoft Learn, `cmd`), so
 * without it the first and last quotes of <line> would be eaten instead. Node's own
 * `shell: true` does the same (`'/d', '/s', '/c', `"${command}"``, lib/child_process.js).
 * /e:ON and /v:OFF pin command extensions on and delayed expansion (`!VAR!`) off whatever
 * the registry says; the `%` neutralisation below needs extensions.
 *
 * Quoting rules applied to the command and every arg:
 *   1. Double trailing backslashes (a trailing \ would escape the closing ")
 *   2. Escape embedded " as ""
 *   3. Replace % with %%cd:~,% so cmd.exe cannot expand %VAR% (see escapeForCmdExe)
 *   4. Wrap in double quotes unconditionally
 */

/**
 * Neutralise `%` for a cmd.exe command line (`cmd /c "..."`, not a batch file).
 *
 * Doubling `%` to `%%` does NOT work here: `%%` is only an escape inside a batch file. On a
 * command line it reaches the program unchanged and `%VAR%` still expands. Instead each `%` is
 * replaced with `%%cd:~,%`. `%cd:~,%` is the built-in dynamic variable `cd` with a substring
 * range that selects zero characters, so it expands to the empty string; the leading `%` is left
 * as a literal. The net effect is the single original `%`, and `%VAR%` becomes
 * `%%cd:~,%VAR%%cd:~,%`, which expands to the literal text `%VAR%`. The `~` substring syntax
 * needs command extensions, hence /e:ON.
 *
 * Source: Rust's standard library uses exactly this in `append_bat_arg` for its BatBadBut
 * (CVE-2024-24576) mitigation, crediting yt-dlp:
 * https://github.com/rust-lang/rust/blob/master/library/std/src/sys/args/windows.rs
 * and its CI round-trips `%hello`, `%PATH%`, `%%cd:~,%` and `%PATH%PATH%` through a batch
 * file unchanged: tests/ui/std/windows-bat-args.rs.
 */
export function escapeForCmdExe(s: string): string {
  return s
    .replace(/(\\+)$/, '$1$1')  // double trailing backslashes
    .replace(/"/g, '""')         // escape embedded quotes
    .replace(/%/g, '%%cd:~,%');  // empty-substring trick: stops %VAR% expansion, leaves one literal %
}

export function resolveWrapSpawn(
  cmd: string,
  args: string[],
  platform = process.platform
): { cmd: string; spawnArgs: string[]; windowsVerbatimArguments?: true } {
  if (platform !== 'win32') {
    return { cmd, spawnArgs: args };
  }
  const escapedCmd = `"${escapeForCmdExe(cmd)}"`;
  const escapedArgs = args.map((a) => `"${escapeForCmdExe(a)}"`);
  // Outer quote pair is stripped by cmd.exe because of /s; see the header comment.
  const commandLine = `"${[escapedCmd, ...escapedArgs].join(' ')}"`;
  return {
    cmd: process.env['ComSpec'] ?? 'cmd.exe',
    spawnArgs: ['/e:ON', '/v:OFF', '/d', '/s', '/c', commandLine],
    windowsVerbatimArguments: true,
  };
}
