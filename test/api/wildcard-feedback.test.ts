import { createWildcardFeedbackService } from '../../src/api/wildcard-feedback.js';

describe('createWildcardFeedbackService', () => {
  const realFetch = global.fetch;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 'abc', reference_number: 'AB12CD34EF56' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      })
    );
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = realFetch;
  });

  test('sends the collector it was given, not the SDK default', async () => {
    const service = createWildcardFeedbackService({ apiKey: 'pub_key', baseUrl: 'https://coolhandlabs.com' });
    await service.createFeedback({ explanation: 'blocked', creator_type: 'agent', collector: 'coolhand-cli-0.16.0/wildcard' });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://coolhandlabs.com/api/v2/llm_request_log_feedbacks');
    const body = JSON.parse(init.body as string) as { llm_request_log_feedback: Record<string, unknown> };
    expect(body.llm_request_log_feedback.collector).toBe('coolhand-cli-0.16.0/wildcard');
    expect(body.llm_request_log_feedback.explanation).toBe('blocked');
  });

  test('returns the response, including a reference_number', async () => {
    const service = createWildcardFeedbackService({ apiKey: 'pub_key', baseUrl: 'https://coolhandlabs.com' });
    const result = await service.createFeedback({ explanation: 'blocked', collector: 'coolhand-cli-0.16.0/wildcard' });
    expect(result).toEqual(expect.objectContaining({ reference_number: 'AB12CD34EF56' }));
  });
});
