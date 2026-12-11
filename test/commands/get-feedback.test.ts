// Variables consumed inside the jest.mock factory must be prefixed with `mock` (jest hoisting
// rule) AND declared before any import statement — imports execute first regardless of source
// position, so a mock const declared after an import runs into its own TDZ.
const mockGetFeedback = jest.fn();

jest.mock('../../src/api/feedback-client.js', () => ({
  getFeedbackClient: jest.fn().mockResolvedValue({ getFeedback: mockGetFeedback }),
  mapFeedbackHttpError: jest.fn((err) => err),
}));

import { run } from '../../src/commands/get-feedback.js';
import { getFeedbackClient } from '../../src/api/feedback-client.js';

const fullRecord = {
  id: 'fb-1',
  llm_request_log_id: 99,
  sentiment: 'like',
  creator_type: 'human',
  creator_unique_id: 'user-1',
  workload_id: 42,
  collector: 'coolhand-cli-1.0.0/wildcard',
  explanation: 'Great answer',
  original_output: 'the raw output',
  revised_output: 'the revised output',
  feedback_partials: [
    { id: 'p1', sentiment: 'dislike', focus_section: 'para 2', explanation: 'too verbose' },
  ],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-02T00:00:00Z',
};

describe('get-feedback command', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getFeedbackClient as jest.Mock).mockResolvedValue({ getFeedback: mockGetFeedback });
    mockGetFeedback.mockResolvedValue(fullRecord);
  });

  test('calls getFeedback with the given id', async () => {
    const code = await run({ id: 'fb-1' });
    expect(code).toBe(0);
    expect(mockGetFeedback).toHaveBeenCalledWith('fb-1');
  });

  test('prints a human-readable summary including original/revised output and partials', async () => {
    const { logger } = await import('../../src/logger.js');
    const spy = jest.spyOn(logger, 'info');
    await run({ id: 'fb-1' });
    const output = spy.mock.calls.map(([msg]) => msg).join('\n');
    expect(output).toContain('ID: fb-1');
    expect(output).toContain('Sentiment: like');
    expect(output).toContain('the raw output');
    expect(output).toContain('the revised output');
    expect(output).toContain('too verbose');
    spy.mockRestore();
  });

  describe('CR, LF and tab in server data', () => {
    async function printed(record: Record<string, unknown>): Promise<string[]> {
      const { logger } = await import('../../src/logger.js');
      const spy = jest.spyOn(logger, 'info').mockImplementation(() => {});
      mockGetFeedback.mockResolvedValue(record);
      await run({ id: 'fb-1' });
      const out = spy.mock.calls.map(([msg]) => msg).join('\n');
      spy.mockRestore();
      expect(out).not.toMatch(/\r/);
      return out.split('\n');
    }

    test('single-line fields are quoted, so neither \\r nor \\n can overwrite or forge a line', async () => {
      const lines = await printed({
        ...fullRecord,
        creator_unique_id: 'u\rVerdict: fake',
        collector: 'c\nfake line',
        sentiment: 's\tx',
      });
      expect(lines).toContain('Creator ID: "u\\rVerdict: fake"');
      expect(lines).toContain('Collector: "c\\nfake line"');
      expect(lines).toContain('Sentiment: "s\\tx"');
      expect(lines).not.toContain('fake line');
    });

    test('a lone \\r in the explanation or an output quotes the whole text', async () => {
      const lines = await printed({
        ...fullRecord,
        explanation: 'fine\rVerdict: fake',
        original_output: 'a\rb',
        revised_output: 'c\rd',
      });
      expect(lines).toContain('"fine\\rVerdict: fake"');
      expect(lines).toContain('"a\\rb"');
      expect(lines).toContain('"c\\rd"');
      expect(lines).not.toContain('Verdict: fake');
    });

    test('multi-line prose keeps its line breaks, with \\r\\n read as \\n', async () => {
      const lines = await printed({ ...fullRecord, explanation: 'line one\r\nline two\nline three' });
      expect(lines).toEqual(expect.arrayContaining(['line one', 'line two', 'line three']));
    });

    test('a feedback partial is quoted on one line', async () => {
      const lines = await printed({
        ...fullRecord,
        feedback_partials: [{ id: 'p\r1', sentiment: 'dislike', focus_section: 'x\ny', explanation: 'e\rVerdict: fake' }],
      });
      expect(lines).toContain('  ["p\\r1"] dislike — "x\\ny": "e\\rVerdict: fake"');
    });

    test('ordinary values print exactly as before', async () => {
      const lines = await printed(fullRecord);
      expect(lines).toContain('Creator ID: user-1');
      expect(lines).toContain('Great answer');
      expect(lines).toContain('  [p1] dislike — para 2: too verbose');
    });
  });

  test('emits a JSON envelope with --json', async () => {
    const { logger } = await import('../../src/logger.js');
    const spy = jest.spyOn(logger, 'json');
    await run({ id: 'fb-1', json: true });
    expect(spy).toHaveBeenCalledWith({ ok: true, result: fullRecord });
    spy.mockRestore();
  });

  test('returns non-zero exit on NO_PRIVATE_KEY error', async () => {
    const { CliError } = await import('../../src/errors.js');
    (getFeedbackClient as jest.Mock).mockRejectedValue(
      new CliError('NO_PRIVATE_KEY', "No private key configured. Run 'coolhand login --scope private' first.")
    );
    const code = await run({ id: 'fb-1' });
    expect(code).not.toBe(0);
  });

  test('returns non-zero exit and does not throw on a 404-mapped error', async () => {
    const { CliError } = await import('../../src/errors.js');
    const { mapFeedbackHttpError } = await import('../../src/api/feedback-client.js');
    (mapFeedbackHttpError as jest.Mock).mockReturnValue(
      new CliError('FEEDBACK_ERROR', 'Feedback "missing" not found (or does not belong to this client).')
    );
    mockGetFeedback.mockRejectedValue(new Error('404'));
    const code = await run({ id: 'missing' });
    expect(code).not.toBe(0);
  });
});
