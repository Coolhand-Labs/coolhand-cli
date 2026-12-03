/**
 * Waits until everything written to `stream` so far has been handed to the OS. On a pipe, stdout
 * writes are asynchronous, and `process.exit` drops whatever the pipe did not take yet (a reader
 * that stops at 64 KB loses the rest of a large `--json` reply). A stream that is already closed,
 * or whose reader has gone away, counts as flushed.
 */
function flush(stream: NodeJS.WriteStream): Promise<void> {
  return new Promise((resolve) => {
    if (stream.destroyed || !stream.writable) {
      resolve();
      return;
    }
    stream.once('error', () => resolve());
    stream.write('', () => resolve());
  });
}

/** `process.exit(code)` after stdout and stderr have drained, so no output is lost. */
export async function exitAfterFlush(code: number): Promise<never> {
  await Promise.all([flush(process.stdout), flush(process.stderr)]);
  return process.exit(code);
}
