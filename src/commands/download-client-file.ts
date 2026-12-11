import { promises as fs } from 'fs';
import * as path from 'path';
import { randomBytes } from 'crypto';
import type { DownloadedClientFile } from 'coolhand-node';
import { CliError, ExitCode } from '../errors.js';
import { logger, redact } from '../logger.js';
import { getClientFileClient, mapClientFileHttpError } from '../api/client-file-client.js';
import type { DownloadClientFileOptions } from '../types.js';

/**
 * Reduces a server-supplied filename to a safe single path segment. Splitting on both `/` and `\`
 * is what drops Windows-style separators on POSIX (`path.basename` would leave them intact), and
 * `.`/`..` are rejected because either could place the file outside the intended directory.
 */
export function safeFilename(raw: string | null, fallback: string): string {
  const last = (raw ?? '').split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const cleaned = last.replace(/[\x00-\x1f\x7f]/g, '_').trim();
  return cleaned === '' || cleaned === '.' || cleaned === '..' ? fallback : cleaned;
}

async function resolveDestination(opts: DownloadClientFileOptions, downloaded: DownloadedClientFile): Promise<string> {
  const filename = safeFilename(downloaded.filename, safeFilename(`client-file-${opts.id}`, 'client-file'));
  const output = opts.output;
  const existing = output === undefined ? null : await fs.stat(output).catch(() => null);
  if (output !== undefined && !existing?.isDirectory()) {
    return path.resolve(process.cwd(), output);
  }
  // The name is server-chosen here (cwd, or inside an --output directory). A leading dot would let
  // one client admin plant or replace `.npmrc`, `.bashrc`, `.envrc` and the like for another.
  if (filename.startsWith('.')) {
    throw new CliError(
      'UNSAFE_FILENAME',
      `Refusing to write the server-provided filename "${filename}": names starting with "." are not allowed. Use --output to choose the path.`
    );
  }
  return path.resolve(process.cwd(), output === undefined ? filename : path.join(output, filename));
}

/**
 * Writes `content` to `destination` without ever following a symlink at that path. Without `force`,
 * `wx` (O_CREAT|O_EXCL) fails with EEXIST on any existing entry, including a symlink. With `force`,
 * the bytes go to a temp file in the same directory which is renamed over the destination, so an
 * existing symlink is replaced rather than written through (the same approach as `writeEnvKey`).
 */
async function writeNoFollow(destination: string, content: Buffer, force: boolean): Promise<void> {
  if (!force) {
    await fs.writeFile(destination, content, { flag: 'wx', mode: 0o600 });
    return;
  }
  const tmpPath = path.join(path.dirname(destination), `.${path.basename(destination)}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    await fs.writeFile(tmpPath, content, { flag: 'wx', mode: 0o600 });
    await fs.rename(tmpPath, destination);
  } catch (err) {
    await fs.rm(tmpPath, { force: true }).catch(() => undefined);
    throw err;
  }
}

export async function run(opts: DownloadClientFileOptions): Promise<number> {
  try {
    const coolhand = await getClientFileClient({ clientId: opts.clientId });

    let downloaded: DownloadedClientFile;
    try {
      downloaded = await coolhand.downloadClientFile(opts.id);
    } catch (err) {
      throw mapClientFileHttpError(err, `Client file "${opts.id}" not found (or does not belong to this client).`);
    }

    const destination = await resolveDestination(opts, downloaded);
    try {
      await writeNoFollow(destination, downloaded.content, opts.force === true);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new CliError(
          'OUTPUT_EXISTS',
          `Refusing to overwrite existing file at ${destination}. Use --force to overwrite it or --output to choose another path.`
        );
      }
      throw new CliError('CLIENT_FILE_ERROR', `Cannot write "${destination}": ${(err as Error).message}`);
    }

    const sizeBytes = downloaded.content.length;
    if (opts.json) {
      logger.json({
        ok: true,
        result: { id: opts.id, path: destination, sizeBytes, contentType: downloaded.contentType },
      });
    } else {
      logger.info(`Saved client file ${opts.id} to ${destination} (${sizeBytes} bytes).`);
    }
    return ExitCode.OK;
  } catch (err) {
    if (err instanceof CliError) {
      if (opts.json) {
        logger.json({ ok: false, error: err.code, message: redact(err.message) });
      } else {
        logger.info(`Error: ${redact(err.message)} [${err.code}]`);
      }
      return err.exitCode;
    }
    throw err;
  }
}
