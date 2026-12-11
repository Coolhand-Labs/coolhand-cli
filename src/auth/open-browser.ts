import { spawn } from 'child_process';
import * as path from 'path';
import { logger } from '../logger.js';

interface OpenBrowserDeps {
  platform?: NodeJS.Platform;
  spawnFn?: typeof spawn;
}

/**
 * Returns the URL to hand to rundll32 on Windows, or null if it is not safe to.
 *
 * `rundll32 url.dll,FileProtocolHandler <target>` opens whatever the shell associates with
 * <target>, so a file path or a `file:`/`ms-*:` URI would launch a program or document. Only
 * http(s) URLs are allowed. Parsing also normalises the string (spaces, quotes and other
 * unsafe characters become percent escapes), and the whitespace/quote check below is a belt-and-
 * braces guard so the argument can never be split or re-quoted on the way to rundll32.
 */
function windowsSafeUrl(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  if (/[\s"]/.test(parsed.href)) {
    return null;
  }
  return parsed.href;
}

export async function openBrowser(url: string, deps: OpenBrowserDeps = {}): Promise<void> {
  const platform = deps.platform ?? process.platform;
  const spawnFn = deps.spawnFn ?? spawn;

  let command: string;
  let args: string[];
  if (platform === 'darwin') {
    command = 'open';
    args = [url];
  } else if (platform === 'win32') {
    // No shell on Windows: cmd.exe would re-interpret `%`, `&`, `^` and quotes in the URL (the
    // login URL is full of `%3A` and `&`). rundll32 receives the URL as a plain argv entry, the
    // same call skratchdot/open-golang makes (exec.Command(rundll32, "url.dll,FileProtocolHandler", url)).
    const safe = windowsSafeUrl(url);
    if (safe === null) {
      logger.warn('Refusing to launch a browser for a URL that is not a plain http(s) URL. Open the URL manually.');
      return;
    }
    command = path.win32.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'rundll32.exe');
    args = ['url.dll,FileProtocolHandler', safe];
  } else {
    command = 'xdg-open';
    args = [url];
  }

  try {
    const child = spawnFn(command, args, { detached: true, stdio: 'ignore' });
    child.on('error', (err) => {
      logger.warn(`Failed to open browser (${command}): ${err.message}. Open the URL manually.`);
    });
    child.unref();
  } catch (err) {
    logger.warn(`Failed to launch browser (${command}): ${(err as Error).message}. Open the URL manually.`);
  }
}
