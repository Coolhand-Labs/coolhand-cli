import { createServer, IncomingMessage, ServerResponse, Server } from 'http';
import { AddressInfo } from 'net';
import { CliError } from '../errors.js';
import { safeEqual } from './state.js';
import { SUCCESS_HTML, errorHtml } from './success-page.js';
import type { CallbackResult } from '../types.js';

const LOOPBACK = '127.0.0.1';

export interface StartCallbackServerOptions {
  expectedState: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface CallbackServerHandle {
  port: number;
  result: Promise<CallbackResult>;
  close(): Promise<void>;
}

export async function startCallbackServer(opts: StartCallbackServerOptions): Promise<CallbackServerHandle> {
  let resolveResult!: (value: CallbackResult) => void;
  let rejectResult!: (err: Error) => void;
  const result = new Promise<CallbackResult>((resolve, reject) => {
    resolveResult = resolve;
    rejectResult = reject;
  });

  let consumed = false;
  let port = 0;
  let timer: NodeJS.Timeout | undefined;

  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    handleRequest(req, res);
  });

  function closeServerSoon(): void {
    setImmediate(() => {
      server.close();
    });
  }

  function handleRequest(req: IncomingMessage, res: ServerResponse): void {
    // The browser is sent to `http://127.0.0.1:<port>/callback`, so a legitimate request always
    // carries that exact Host. Anything else (e.g. a DNS-rebinding page) is refused. This is deliberately
    // strict: if a different redirect host is ever introduced, this check must change with it.
    if (req.headers.host !== `${LOOPBACK}:${port}`) {
      res.statusCode = 400;
      res.end();
      return;
    }

    let url: URL;
    try {
      url = new URL(req.url ?? '/', `http://${LOOPBACK}`);
    } catch {
      // A malformed request target (`GET //[`) must not throw out of the handler and kill the login.
      res.statusCode = 400;
      res.end();
      return;
    }

    if (req.method !== 'GET') {
      res.statusCode = 405;
      res.setHeader('Allow', 'GET');
      res.end();
      return;
    }

    if (url.pathname !== '/callback') {
      res.statusCode = 404;
      res.end();
      return;
    }

    if (consumed) {
      res.statusCode = 410;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(errorHtml('This callback has already been processed. You can close this tab.'));
      return;
    }

    const token = url.searchParams.get('token');
    const state = url.searchParams.get('state');
    const clientName = url.searchParams.get('client_name');
    const clientId = url.searchParams.get('client_id');
    const privateToken = url.searchParams.get('private_token') ?? undefined;

    if (!state || !safeEqual(state, opts.expectedState)) {
      // Answer a stray or forged request, but keep waiting for the real redirect: a request
      // that cannot prove it holds the state must not be able to end the login in progress.
      res.statusCode = 400;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(errorHtml('State parameter mismatch. This may be a forged or stale request.'));
      return;
    }

    // Only reachable with a valid state, so an unauthenticated request cannot end the login here.
    if (!clientId || !clientName || (!token && !privateToken)) {
      consumed = true;
      res.statusCode = 400;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(errorHtml('Callback was missing required parameters.'));
      rejectResult(
        new CliError(
          'INVALID_CALLBACK',
          'Callback was missing client_id, client_name, or any token. Make sure your Coolhand server is up to date.'
        )
      );
      closeServerSoon();
      return;
    }

    consumed = true;
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    // The callback URL carries the tokens: keep it out of Referer headers and caches.
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    res.end(SUCCESS_HTML);
    resolveResult({ token: token ?? undefined, clientName, clientId, private_token: privateToken });
    closeServerSoon();
  }

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, LOOPBACK, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const address = server.address() as AddressInfo | null;
  if (!address || typeof address === 'string') {
    server.close();
    throw new CliError('INVALID_REDIRECT_URI', 'Could not determine local callback port.');
  }
  port = address.port;

  timer = setTimeout(() => {
    if (!consumed) {
      consumed = true;
      rejectResult(new CliError('TIMEOUT', `No callback received within ${opts.timeoutMs}ms.`));
      closeServerSoon();
    }
  }, opts.timeoutMs);
  timer.unref?.();

  if (opts.signal) {
    if (opts.signal.aborted) {
      if (!consumed) {
        consumed = true;
        rejectResult(new CliError('TIMEOUT', 'Operation aborted before callback received.'));
        closeServerSoon();
      }
    } else {
      opts.signal.addEventListener(
        'abort',
        () => {
          if (!consumed) {
            consumed = true;
            rejectResult(new CliError('TIMEOUT', 'Operation aborted before callback received.'));
            closeServerSoon();
          }
        },
        { once: true }
      );
    }
  }

  const cleanup = (): void => {
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
  result.finally(cleanup).catch(() => undefined);

  async function close(): Promise<void> {
    cleanup();
    if (!consumed) {
      consumed = true;
      rejectResult(new CliError('TIMEOUT', 'Callback server closed before receiving a request.'));
    }
    await new Promise<void>((resolve) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close(() => resolve());
    });
  }

  return { port, result, close };
}
