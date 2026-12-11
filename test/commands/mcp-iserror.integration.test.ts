import { logger } from '../../src/logger.js';
import { run as closeOptimization } from '../../src/commands/close-optimization.js';
import { run as getOptimization } from '../../src/commands/get-optimization.js';

jest.mock('../../src/config.js', () => ({
  loadConfig: jest.fn(),
  resolveClient: jest.fn(),
}));
import { loadConfig, resolveClient } from '../../src/config.js';

const mockFetch = jest.fn();
global.fetch = mockFetch as unknown as typeof fetch;

const client = {
  client_id: 'client-1',
  client_name: 'Test Client',
  api_key: 'pub_key',
  private_key: 'priv_key_abc',
  base_url: 'https://coolhandlabs.com',
  saved_at: new Date().toISOString(),
};

const respond = (result: unknown) =>
  mockFetch.mockResolvedValue({
    ok: true,
    status: 200,
    text: () => Promise.resolve(JSON.stringify({ jsonrpc: '2.0', id: 1, result })),
  });

const invalidArgs = 'Invalid arguments: value at `/reason_code` is not one of: ["other"]';

// Real mcpCall with only fetch faked: what a command prints and returns when the server flags a result isError.
describe('MCP results flagged isError', () => {
  let info: jest.SpyInstance;
  let json: jest.SpyInstance;

  beforeEach(() => {
    jest.resetAllMocks();
    (loadConfig as jest.Mock).mockResolvedValue({ version: 1, default_client_id: 'client-1', clients: { 'client-1': client } });
    (resolveClient as jest.Mock).mockResolvedValue(client);
    info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    json = jest.spyOn(logger, 'json').mockImplementation(() => undefined);
  });

  afterEach(() => {
    info.mockRestore();
    json.mockRestore();
  });

  test('text mode prints the server message as an error and exits non-zero', async () => {
    respond({ content: [{ type: 'text', text: invalidArgs }], isError: true });
    const code = await closeOptimization({ id: 'opt-1', reasonCode: 'because' });
    expect(code).toBe(1);
    expect(info).toHaveBeenCalledWith(`Error: ${invalidArgs} [MCP_ERROR]`);
  });

  test('--json emits ok:false in the same shape as other errors', async () => {
    respond({ content: [{ type: 'text', text: invalidArgs }], isError: true });
    const code = await closeOptimization({ id: 'opt-1', reasonCode: 'because', json: true });
    expect(code).toBe(1);
    expect(json).toHaveBeenCalledWith({ ok: false, error: 'MCP_ERROR', message: invalidArgs });
  });

  test('a normal tool-level { error } payload still reports its message', async () => {
    respond({ error: 'Optimization not found' });
    const code = await getOptimization({ id: 'opt-1', json: true });
    expect(code).toBe(1);
    expect(json).toHaveBeenCalledWith({ ok: false, error: 'MCP_ERROR', message: 'Optimization not found' });
  });

  test('a successful result is unaffected', async () => {
    respond({ optimization: { id: 'opt-1' } });
    const code = await getOptimization({ id: 'opt-1', json: true });
    expect(code).toBe(0);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
  });
});
