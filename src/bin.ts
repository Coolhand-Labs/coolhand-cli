#!/usr/bin/env node
import { ExitCode } from './errors.js';
import { exitAfterFlush } from './exit.js';
import { logger, redact } from './logger.js';

/**
 * Runs on every Claude Code session start, so the hook's two commands skip `cli.js`, whose imports
 * (the whole command table and the API client) cost several times the node start-up itself. A
 * person asking for help gets the regular path.
 */
const INBOX_COMMANDS = new Set(['inbox', '__inbox-refresh']);

async function main(argv: string[]): Promise<number | undefined> {
  const [command, ...rest] = argv;
  if (INBOX_COMMANDS.has(command) && !rest.includes('--help') && !rest.includes('-h')) {
    const inbox = await import('./commands/inbox.js');
    // A hook reader that has already gone away must not turn the line into an error on stderr.
    process.stdout.on('error', () => undefined);
    // Not process.exit: let the one line reach a piped stdout first.
    process.exitCode = await (command === 'inbox' ? inbox.runInboxCommand(rest) : inbox.runInboxRefreshCommand(rest));
    return undefined;
  }
  const { run } = await import('./cli.js');
  return run(argv);
}

main(process.argv.slice(2))
  .then(async (code) => {
    if (code !== undefined) {
      await exitAfterFlush(code);
    }
  })
  .catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    logger.info(`Unexpected error: ${redact(message)}`);
    return exitAfterFlush(ExitCode.INTERNAL);
  });
