/**
 * Waits until everything written to `stream` so far has been handed to the OS. A pipe can take
 * writes asynchronously (it does on macOS), and `process.exit` drops whatever the pipe did not take
 * yet, so a reader that stops at 64 KB lost the rest of a large `--json` reply. A stream that is
 * already closed, or whose reader has gone away, counts as flushed.
 */
function flush(stream: NodeJS.WriteStream): Promise<void> {
  return new Promise((resolve) => {
    // A failed write destroys the stream at once but emits its 'error' a tick later, and the write
    // callback fires before that; the listener stays so the error is handled either way.
    stream.once('error', () => resolve());
    if (stream.destroyed || !stream.writable) {
      resolve();
      return;
    }
    stream.write('', () => resolve());
  });
}

/** `process.exit(code)` after stdout and stderr have drained, so no output is lost. */
export async function exitAfterFlush(code: number): Promise<never> {
  await Promise.all([flush(process.stdout), flush(process.stderr)]);
  return process.exit(code);
}
