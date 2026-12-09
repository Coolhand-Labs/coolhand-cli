// Variables consumed inside the jest.mock factory must be prefixed with `mock` (jest hoisting
// rule) AND declared before any import statement.
const mockGetApprenticeComparison = jest.fn();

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
import { run } from '../../src/commands/get-apprentice-comparison.js';
import { getTemplateClient } from '../../src/api/template-client.js';
import { logger } from '../../src/logger.js';
import { apprenticeComparisonExample, apprenticeComparisonSummary } from '../fixtures/apprentice-comparison.js';

const pagination = {
  current_page: 1,
  per_page: 25,
  total_count: 1,
  total_pages: 1,
  has_next_page: false,
  has_prev_page: false,
};
const response = { summary: apprenticeComparisonSummary, examples: [apprenticeComparisonExample], pagination };

describe('get-apprentice-comparison command', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getTemplateClient as jest.Mock).mockResolvedValue({ getApprenticeComparison: mockGetApprenticeComparison });
    mockGetApprenticeComparison.mockResolvedValue(response);
  });

  test('calls getApprenticeComparison with empty params when no flags given', async () => {
    expect(await run({})).toBe(0);
    expect(mockGetApprenticeComparison).toHaveBeenCalledWith({});
  });

  test('maps every option to the SDK params, --per to `per`', async () => {
    await run({
      workloadId: 'wl_1',
      since: '2026-12-01T00:00:00Z',
      until: '2026-12-08T00:00:00Z',
      category: 'champion_right',
      answerKey: 'category_id',
      page: 2,
      per: 50,
    });
    expect(mockGetApprenticeComparison).toHaveBeenCalledWith({
      workloadId: 'wl_1',
      since: '2026-12-01T00:00:00Z',
      until: '2026-12-08T00:00:00Z',
      category: 'champion_right',
      answerKey: 'category_id',
      page: 2,
      per: 50,
    });
  });

  test('forwards --client-id to getTemplateClient', async () => {
    await run({ clientId: 'my-client' });
    expect(getTemplateClient).toHaveBeenCalledWith({ clientId: 'my-client' });
  });

  test('prints the summary, one row per example and the pagination line', async () => {
    const spy = jest.spyOn(logger, 'info');
    await run({});
    const text = spy.mock.calls.map(([msg]) => msg).join('\n');
    expect(text).toContain('Calls: 1 (0 without the answer key)');
    expect(text).toContain('Agreement rate: 0.0% (1 disagreements, 100.0% settled');
    expect(text).toContain('Verdict: insufficient_data: apprentice right 1, champion right 0 (1 decisive, 10 needed, p=1)');
    expect(text).toContain('log_1  apprentice_right  differ  apprentice=cat_b  champion=cat_a  confidence=0.91  human=cat_b');
    expect(text).toContain('Page 1 of 1 (1 total)');
    spy.mockRestore();
  });

  test('a window with no calls prints n/a rates and no examples', async () => {
    mockGetApprenticeComparison.mockResolvedValue({
      summary: { ...apprenticeComparisonSummary, answer_key: null, calls: 0, agreement_rate: null, label_coverage: null },
      examples: [],
      pagination: { ...pagination, total_count: 0, total_pages: 0 },
    });
    const spy = jest.spyOn(logger, 'info');
    expect(await run({})).toBe(0);
    const text = spy.mock.calls.map(([msg]) => msg).join('\n');
    expect(text).toContain('Answer key: none');
    expect(text).toContain('Agreement rate: n/a');
    expect(text).toContain('No examples on this page.');
    spy.mockRestore();
  });

  test('says when the summary covers only the newest calls', async () => {
    mockGetApprenticeComparison.mockResolvedValue({
      ...response,
      summary: { ...apprenticeComparisonSummary, truncated: true },
    });
    const spy = jest.spyOn(logger, 'info');
    await run({});
    expect(spy.mock.calls.map(([msg]) => msg).join('\n')).toContain('newest only (server cap hit)');
    spy.mockRestore();
  });

  test('emits a JSON envelope with --json', async () => {
    const spy = jest.spyOn(logger, 'json');
    await run({ json: true });
    expect(spy).toHaveBeenCalledWith({ ok: true, result: response });
    spy.mockRestore();
  });

  test('a rejected key (e.g. the public one) is reported with a re-login hint, as JSON with --json', async () => {
    mockGetApprenticeComparison.mockRejectedValue(new HttpError('Apprentice comparison request failed (401): {}', 401));
    const spy = jest.spyOn(logger, 'json');
    expect(await run({ json: true })).toBe(1);
    expect(spy).toHaveBeenCalledWith({
      ok: false,
      error: 'APPRENTICE_COMPARISON_ERROR',
      message: expect.stringContaining('coolhand login --scope private'),
    });
    spy.mockRestore();
  });

  test('a 422 keeps the server field errors', async () => {
    mockGetApprenticeComparison.mockRejectedValue(
      new HttpError('Apprentice comparison request failed (422): {"errors":{"category":["is not included"]}}', 422)
    );
    const spy = jest.spyOn(logger, 'info');
    expect(await run({})).toBe(1);
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('{"errors":{"category":["is not included"]}} [APPRENTICE_COMPARISON_ERROR]'));
    spy.mockRestore();
  });

  test('a 504 tells the caller to shorten the window or pass --workload-id', async () => {
    mockGetApprenticeComparison.mockRejectedValue(
      new HttpError('Apprentice comparison request failed (504): {"errors":{"system":["timed out"]}}', 504)
    );
    const spy = jest.spyOn(logger, 'json');
    expect(await run({ json: true })).toBe(1);
    expect(spy).toHaveBeenCalledWith({
      ok: false,
      error: 'APPRENTICE_COMPARISON_ERROR',
      message: expect.stringMatching(/Shorten the window.*--workload-id/),
    });
    spy.mockRestore();
  });

  test('a network failure is wrapped, not thrown', async () => {
    mockGetApprenticeComparison.mockRejectedValue(new Error('ECONNREFUSED'));
    const spy = jest.spyOn(logger, 'info');
    expect(await run({})).toBe(1);
    expect(spy).toHaveBeenCalledWith('Error: Apprentice comparison request failed: ECONNREFUSED [APPRENTICE_COMPARISON_ERROR]');
    spy.mockRestore();
  });

  test('returns non-zero exit on NO_PRIVATE_KEY error', async () => {
    const { CliError } = await import('../../src/errors.js');
    (getTemplateClient as jest.Mock).mockRejectedValue(new CliError('NO_PRIVATE_KEY', 'no key'));
    expect(await run({})).toBe(1);
    expect(mockGetApprenticeComparison).not.toHaveBeenCalled();
  });
});
