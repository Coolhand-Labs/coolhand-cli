import { CliError } from '../../src/errors.js';

jest.mock('../../src/proxy/certs.js', () => ({
  getOrCreateCA: jest.fn(),
  getCertPath: jest.fn(),
}));
jest.mock('../../src/proxy/proxy.js', () => ({
  startProxy: jest.fn(),
}));
jest.mock('../../src/config.js', () => ({
  loadConfig: jest.fn(),
  resolveClient: jest.fn(),
}));

import { EventEmitter } from 'events';
import { endpointForBaseUrl, runWrapped } from '../../src/proxy/wrap-runner.js';
import { loadConfig, resolveClient } from '../../src/config.js';
import { getOrCreateCA, getCertPath } from '../../src/proxy/certs.js';

describe('endpointForBaseUrl', () => {
  test('returns undefined for the default base_url', () => {
    expect(endpointForBaseUrl('https://coolhandlabs.com')).toBeUndefined();
  });

  test('returns undefined for an empty base_url', () => {
    expect(endpointForBaseUrl('')).toBeUndefined();
  });

  test('builds the ingest endpoint for a non-default https base_url', () => {
    expect(endpointForBaseUrl('https://staging.coolhandlabs.com')).toBe(
      'https://staging.coolhandlabs.com/api/v2/llm_request_logs'
    );
  });

  test('allows http for localhost', () => {
    expect(endpointForBaseUrl('http://localhost:4000')).toBe(
      'http://localhost:4000/api/v2/llm_request_logs'
    );
  });

  test('rejects http for a non-loopback host', () => {
    expect(() => endpointForBaseUrl('http://internal-mirror.corp')).toThrow(CliError);
    try {
      endpointForBaseUrl('http://internal-mirror.corp');
      throw new Error('expected endpointForBaseUrl to throw');
    } catch (err) {
      expect(err).toBeInstanceOf(CliError);
      expect((err as CliError).code).toBe('INVALID_BASE_URL');
    }
  });

  test('rejects an unparseable base_url', () => {
    expect(() => endpointForBaseUrl('not a url')).toThrow(CliError);
  });
});

describe('runWrapped environment', () => {
  const saved = process.env.COOLHAND_PRIVATE_KEY;
  afterEach(() => {
    if (saved === undefined) {
      delete process.env.COOLHAND_PRIVATE_KEY;
    } else {
      process.env.COOLHAND_PRIVATE_KEY = saved;
    }
  });

  test('gives the child the public key and the proxy, but never a private key from the parent environment', async () => {
    process.env.COOLHAND_PRIVATE_KEY = 'ch_priv_should_not_reach_the_child';
    (loadConfig as jest.Mock).mockResolvedValue({});
    (resolveClient as jest.Mock).mockResolvedValue({ api_key: 'ch_pub_abc', base_url: 'https://coolhandlabs.com' });
    (getOrCreateCA as jest.Mock).mockResolvedValue({ key: 'k', cert: 'c' });
    (getCertPath as jest.Mock).mockReturnValue('/tmp/ca.pem');
    const child = new EventEmitter();
    const spawnFn = jest.fn(() => {
      setImmediate(() => child.emit('close', 0));
      return child;
    });

    const code = await runWrapped('echo', ['hi'], undefined, {
      spawnFn: spawnFn as never,
      startProxyFn: async () => ({ port: 4321, stop: async () => undefined }) as never,
    });

    expect(code).toBe(0);
    const env = (spawnFn.mock.calls[0] as unknown as [string, string[], { env: NodeJS.ProcessEnv }])[2].env;
    expect(env.COOLHAND_API_KEY).toBe('ch_pub_abc');
    expect(env.HTTPS_PROXY).toBe('http://127.0.0.1:4321');
    expect(env).not.toHaveProperty('COOLHAND_PRIVATE_KEY');
  });
});
