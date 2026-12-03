/**
 * The one place the CLI talks to a Paperclip server. `paperclip install` uses it with a board
 * credential; `paperclip heartbeat` uses it with the agent's run token. Nothing else should call
 * Paperclip over HTTP, so version gating, auth headers, error mapping and dry-run behave the same
 * everywhere.
 *
 * Public interface (keep it this small):
 *
 *   new PaperclipClient({ baseUrl, token?, runId?, dryRun?, allowUntestedVersion? })
 *   client.checkVersion()            GET /api/health; throws PAPERCLIP_UNSUPPORTED_VERSION outside the
 *                                    tested range (below), returns the health document.
 *   client.get / post / patch / delete(path, body?)
 *                                    JSON in, JSON out (undefined for an empty body). A non-2xx answer
 *                                    throws a PaperclipHttpError (a CliError with code PAPERCLIP_ERROR) with
 *                                    the status in the message and in `.status`, so a caller can tell a
 *                                    paused assignee (409) or the per-run write cap (429) from a failure.
 *   client.plannedCalls              Writes recorded instead of sent when `dryRun` is on.
 *
 * Auth: `token` is sent as `Authorization: Bearer`. Redirects are refused. It is a board key for install (a loopback
 * `local_trusted` server needs none) or the run JWT (`PAPERCLIP_API_KEY`) inside a heartbeat. `runId`
 * is sent as `X-Paperclip-Run-Id` on every write, which Paperclip requires for cross-issue writes
 * from a run. A token is only ever sent over https, or http to a loopback host, and is never logged.
 *
 * Dry run: GET requests are real (so a plan can look at what exists); every other method is recorded
 * in `plannedCalls` with secret-looking body fields redacted, and answers `{ id: '<new thing id>' }` (POST) or `{}`.
 *
 * Tested range: Paperclip's own version (`GET /api/health`, calendar-based `YYYY.MMDD.N`) is the only
 * compatibility signal, so the gate is a plain min/max pair that is raised only after re-running the
 * spike probes (see docs/paperclip.md). Any pre-release tag counts as outside the range.
 */
import { CliError } from '../errors.js';
import { redact } from '../logger.js';

export const PAPERCLIP_TESTED_MIN_VERSION = '2026.1023.0';
export const PAPERCLIP_TESTED_MAX_VERSION = '2026.1023.0';

/**
 * Paperclip cuts `description` to this many characters in issue lists and `?q=` search (checked on the tested
 * version); `GET /api/issues/<id>` returns it whole. A description of exactly this length may be cut.
 */
export const PAPERCLIP_LIST_DESCRIPTION_LIMIT = 1200;

const DEFAULT_TIMEOUT_MS = 30_000;

export interface PaperclipClientOptions {
  baseUrl: string;
  token?: string;
  runId?: string;
  dryRun?: boolean;
  /** Per-request timeout; default 30s. */
  timeoutMs?: number;
  /** Proceed on a Paperclip version outside the tested range. */
  allowUntestedVersion?: boolean;
}

export interface PlannedCall {
  method: string;
  path: string;
  body?: unknown;
}

export interface PaperclipHealth {
  status?: string;
  version?: string;
  serverVersion?: string;
  deploymentMode?: string;
  [key: string]: unknown;
}

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export class PaperclipHttpError extends CliError {
  constructor(message: string, public readonly status: number) {
    super('PAPERCLIP_ERROR', message);
    this.name = 'PaperclipHttpError';
  }
}

/** `[year, mmdd, build]` of a stable `YYYY.MMDD.N` version, or null for anything else (pre-releases too). */
export function parsePaperclipVersion(version: string): [number, number, number] | null {
  const m = /^(\d{4})\.(\d{4})\.(\d+)$/.exec(version.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function compareVersions(a: [number, number, number], b: [number, number, number]): number {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) {
      return a[i] - b[i];
    }
  }
  return 0;
}

const SECRET_BODY_KEYS = /^(value|secret|webhookSecret|token|password|authorization|api_?key|private_?key)$/i;

/** Copy of a request body with secret-looking fields replaced, for printing a plan. */
export function redactBody(body: unknown): unknown {
  if (Array.isArray(body)) {
    return body.map(redactBody);
  }
  if (body && typeof body === 'object') {
    return Object.fromEntries(
      Object.entries(body as Record<string, unknown>).map(([k, v]) => [
        k,
        SECRET_BODY_KEYS.test(k) ? '<redacted>' : redactBody(v),
      ])
    );
  }
  return body;
}

function isLoopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

function placeholderFor(method: string, path: string): { id?: string } {
  if (method !== 'POST') {
    return {};
  }
  const last = path.split('/').filter(Boolean).pop() ?? 'object';
  return { id: `<new ${last.replace(/s$/, '')} id>` };
}

export class PaperclipClient {
  readonly baseUrl: string;
  readonly dryRun: boolean;
  readonly plannedCalls: PlannedCall[] = [];
  private readonly token?: string;
  private readonly runId?: string;
  private readonly allowUntestedVersion: boolean;
  private readonly timeoutMs: number;

  constructor(opts: PaperclipClientOptions) {
    let url: URL;
    try {
      url = new URL(opts.baseUrl);
    } catch {
      throw new CliError('INVALID_ARGS', `Invalid Paperclip URL: ${opts.baseUrl}`);
    }
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback(url.hostname))) {
      throw new CliError(
        'INVALID_ARGS',
        `Paperclip URL ${url.origin} must use https (http is only allowed for localhost), because the board key is sent to it.`
      );
    }
    if (url.username || url.password) {
      throw new CliError('INVALID_ARGS', 'Paperclip URL must not contain credentials.');
    }
    // A reverse-proxied Paperclip may live under a path prefix; keep it.
    this.baseUrl = url.origin + url.pathname.replace(/\/+$/, '');
    this.token = opts.token || undefined;
    this.runId = opts.runId;
    this.dryRun = opts.dryRun === true;
    this.allowUntestedVersion = opts.allowUntestedVersion === true;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async checkVersion(): Promise<PaperclipHealth> {
    const health = await this.get<PaperclipHealth>('/api/health');
    const version = health?.version ?? health?.serverVersion;
    if (typeof version !== 'string') {
      throw new CliError(
        'PAPERCLIP_UNSUPPORTED_VERSION',
        `Paperclip at ${this.baseUrl} did not report its version${this.token ? '' : ' (an authenticated server only does so for a caller with a credential; `coolhand paperclip install` needs a board key in COOLHAND_PAPERCLIP_BOARD_KEY)'}.`
      );
    }
    if (!this.allowUntestedVersion && !isTestedVersion(version)) {
      throw new CliError(
        'PAPERCLIP_UNSUPPORTED_VERSION',
        `Paperclip ${version} is outside the range this CLI was tested with (${PAPERCLIP_TESTED_MIN_VERSION} to ${PAPERCLIP_TESTED_MAX_VERSION}). Update coolhand-cli, or pass --allow-untested-version to continue at your own risk.`
      );
    }
    return { ...health, version };
  }

  get<T = unknown>(path: string): Promise<T> {
    return this.request<T>('GET', path);
  }

  post<T = unknown>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('POST', path, body);
  }

  patch<T = unknown>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('PATCH', path, body);
  }

  delete<T = unknown>(path: string): Promise<T> {
    return this.request<T>('DELETE', path);
  }

  private async request<T>(method: Method, path: string, body?: unknown): Promise<T> {
    if (this.dryRun && method !== 'GET') {
      this.plannedCalls.push({ method, path, ...(body === undefined ? {} : { body: redactBody(body) }) });
      return placeholderFor(method, path) as T;
    }
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }
    if (this.runId && method !== 'GET') {
      headers['X-Paperclip-Run-Id'] = this.runId;
    }

    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        // The token and bodies (a secret value among them) must not follow a redirect to another origin.
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      throw new CliError('PAPERCLIP_ERROR', `Could not reach Paperclip at ${this.baseUrl}: ${redact((err as Error).message)}`);
    }

    const text = await res.text();
    if (!res.ok) {
      throw new PaperclipHttpError(`Paperclip ${method} ${path} failed (${res.status}): ${redact(errorDetail(text))}${authHint(res.status, this.token)}`, res.status);
    }
    if (!text) {
      return undefined as T;
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new CliError('PAPERCLIP_ERROR', `Paperclip ${method} ${path} returned a body that is not JSON.`);
    }
  }
}

function isTestedVersion(version: string): boolean {
  const parsed = parsePaperclipVersion(version);
  const min = parsePaperclipVersion(PAPERCLIP_TESTED_MIN_VERSION);
  const max = parsePaperclipVersion(PAPERCLIP_TESTED_MAX_VERSION);
  return parsed !== null && min !== null && max !== null && compareVersions(parsed, min) >= 0 && compareVersions(parsed, max) <= 0;
}

function errorDetail(text: string): string {
  try {
    const parsed = JSON.parse(text) as { error?: unknown; message?: unknown };
    const detail = parsed.error ?? parsed.message;
    if (typeof detail === 'string') {
      return detail;
    }
  } catch {
    // not JSON: fall through to the raw text
  }
  return text.slice(0, 300) || 'no response body';
}

function authHint(status: number, token: string | undefined): string {
  if (status !== 401 && status !== 403) {
    return '';
  }
  return token
    ? ' The credential was not accepted for this call.'
    : ' This call needs a board credential: set COOLHAND_PAPERCLIP_BOARD_KEY (create one with `paperclipai auth login`).';
}
