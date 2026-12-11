// Variables consumed inside the jest.mock factory must be prefixed with `mock` (jest hoisting
// rule) AND declared before any import statement.
const mockListExperiments = jest.fn();

class MockHttpError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

jest.mock('coolhand-node', () => ({ HttpError: MockHttpError }));
jest.mock('../../src/api/template-client.js', () => ({
  ...jest.requireActual('../../src/api/template-client.js'),
  getTemplateClient: jest.fn(),
}));

import { HttpError } from 'coolhand-node';
import { run } from '../../src/commands/list-experiments.js';
import { getTemplateClient } from '../../src/api/template-client.js';
import { logger } from '../../src/logger.js';
import { experimentDetail } from '../fixtures/experiment.js';

const pagination = {
  current_page: 2,
  per_page: 25,
  total_count: 30,
  total_pages: 2,
  has_next_page: false,
  has_prev_page: true,
};
const response = { experiments: [experimentDetail], pagination };

describe('list-experiments command', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getTemplateClient as jest.Mock).mockResolvedValue({ listExperiments: mockListExperiments });
    mockListExperiments.mockResolvedValue(response);
  });

  test('calls listExperiments with empty params when no flags given', async () => {
    expect(await run({})).toBe(0);
    expect(mockListExperiments).toHaveBeenCalledWith({});
  });

  test('maps the filters to the SDK params, --per-page to `per`', async () => {
    await run({ status: 'running', origin: 'api', kind: 'prompt', workloadId: 'wl_1', page: 2, perPage: 50 });
    expect(mockListExperiments).toHaveBeenCalledWith({
      status: 'running',
      origin: 'api',
      kind: 'prompt',
      workloadId: 'wl_1',
      page: 2,
      per: 50,
    });
  });

  test('maps --search to the SDK `q` param, and sends nothing when it is absent', async () => {
    await run({ search: 'checkout', status: 'running' });
    expect(mockListExperiments).toHaveBeenLastCalledWith({ status: 'running', q: 'checkout' });
    await run({ status: 'running' });
    expect(mockListExperiments).toHaveBeenLastCalledWith({ status: 'running' });
  });

  test('forwards --client-id to getTemplateClient', async () => {
    await run({ clientId: 'my-client' });
    expect(getTemplateClient).toHaveBeenCalledWith({ clientId: 'my-client' });
  });

  test('says when a row masks a value that looks like an API key', async () => {
    mockListExperiments.mockResolvedValue({
      experiments: [{ ...experimentDetail, key: `release-${'a1'.repeat(20)}` }],
      pagination,
    });
    const spy = jest.spyOn(logger, 'info');
    await run({});
    expect(spy).toHaveBeenLastCalledWith(expect.stringContaining('use --json for the exact values'));
    spy.mockRestore();
  });

  test('prints a pagination hint and one row per experiment', async () => {
    const spy = jest.spyOn(logger, 'info');
    await run({});
    const text = spy.mock.calls.map(([msg]) => msg).join('\n');
    expect(text).toContain('Page 2 of 2 (30 total)');
    expect(text).toContain('exp_1  checkout-copy  (running)  Shorter checkout copy');
    spy.mockRestore();
  });

  describe('a response with no usable pagination', () => {
    test('null pagination still prints the rows and says the page is unknown', async () => {
      mockListExperiments.mockResolvedValue({ experiments: [experimentDetail], pagination: null });
      const spy = jest.spyOn(logger, 'info');
      expect(await run({})).toBe(0);
      const text = spy.mock.calls.map(([msg]) => msg).join('\n');
      spy.mockRestore();
      expect(text).toContain('Pagination unknown (the server sent none the CLI can read)');
      expect(text).toContain('exp_1  checkout-copy  (running)  Shorter checkout copy');
    });

    test('--json passes a null pagination through unchanged', async () => {
      const body = { experiments: [experimentDetail], pagination: null };
      mockListExperiments.mockResolvedValue(body);
      const spy = jest.spyOn(logger, 'json');
      expect(await run({ json: true })).toBe(0);
      expect(spy).toHaveBeenCalledWith({ ok: true, result: body });
      spy.mockRestore();
    });
  });

  describe('items that are not experiment objects', () => {
    async function textFor(experiments: unknown[]): Promise<string> {
      mockListExperiments.mockResolvedValue({ experiments, pagination });
      const spy = jest.spyOn(logger, 'info');
      expect(await run({})).toBe(0);
      const text = spy.mock.calls.map(([msg]) => msg).join('\n');
      spy.mockRestore();
      return text;
    }

    test('a null item is reported under "Other fields" instead of crashing', async () => {
      const text = await textFor([null]);
      expect(text).toContain(`Other fields\n------------\n${JSON.stringify({ experiments: [null] }, null, 2)}`);
    });

    test('a non-object item is reported under "Other fields", not printed as an undefined row', async () => {
      const text = await textFor(['exp_1']);
      expect(text).not.toContain('undefined');
      expect(text).toContain(`Other fields\n------------\n${JSON.stringify({ experiments: ['exp_1'] }, null, 2)}`);
    });

    test('valid items still print as rows alongside the invalid ones', async () => {
      const second = { ...experimentDetail, id: 'exp_2', key: 'pricing-copy', name: 'Pricing copy' };
      const text = await textFor([experimentDetail, null, 42, second, ['nested']]);
      expect(text).toContain('exp_1  checkout-copy  (running)  Shorter checkout copy');
      expect(text).toContain('exp_2  pricing-copy  (running)  Pricing copy');
      expect(text).not.toContain('undefined');
      expect(text).toContain(
        `Other fields\n------------\n${JSON.stringify({ experiments: [null, 42, ['nested']] }, null, 2)}`
      );
    });

    test('--json passes the server body through unchanged', async () => {
      const body = { experiments: [experimentDetail, null, 'exp_1'], pagination };
      mockListExperiments.mockResolvedValue(body);
      const spy = jest.spyOn(logger, 'json');
      expect(await run({ json: true })).toBe(0);
      expect(spy).toHaveBeenCalledWith({ ok: true, result: body });
      spy.mockRestore();
    });
  });

  test('emits a JSON envelope with --json', async () => {
    const spy = jest.spyOn(logger, 'json');
    await run({ json: true });
    expect(spy).toHaveBeenCalledWith({ ok: true, result: response });
    spy.mockRestore();
  });

  test('a rejected key (e.g. the public one) is reported with a re-login hint, as JSON with --json', async () => {
    mockListExperiments.mockRejectedValue(new HttpError('Experiment request failed (401): {}', 401));
    const spy = jest.spyOn(logger, 'json');
    expect(await run({ json: true })).toBe(1);
    expect(spy).toHaveBeenCalledWith({
      ok: false,
      error: 'EXPERIMENT_ERROR',
      message: expect.stringContaining('coolhand login --scope private'),
    });
    spy.mockRestore();
  });

  test('returns non-zero exit on NO_PRIVATE_KEY error', async () => {
    const { CliError } = await import('../../src/errors.js');
    (getTemplateClient as jest.Mock).mockRejectedValue(new CliError('NO_PRIVATE_KEY', 'no key'));
    expect(await run({})).toBe(1);
    expect(mockListExperiments).not.toHaveBeenCalled();
  });
});
