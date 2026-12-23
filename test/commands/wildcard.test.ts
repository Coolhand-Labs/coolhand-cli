import { run, EVIDENCE_TIMEOUT_MS } from '../../src/commands/wildcard.js';
import { CliError } from '../../src/errors.js';

const createFeedbackMock = jest.fn().mockResolvedValue({ id: 1 });

jest.mock('coolhand-node', () => ({
  Coolhand: jest.fn().mockImplementation(() => ({
    createFeedback: createFeedbackMock,
  })),
}));

jest.mock('../../src/config.js', () => ({
  loadConfig: jest.fn().mockResolvedValue({ version: 1, default_client_id: 'acme', clients: {} }),
  resolveClient: jest.fn().mockResolvedValue({
    client_id: 'acme',
    client_name: 'Acme',
    api_key: 'pub_key',
    base_url: 'https://coolhandlabs.com',
    saved_at: 'now',
  }),
}));

const collectEvidenceMock = jest.fn();
jest.mock('../../src/sessions/live-evidence.js', () => ({
  collectEvidence: (...args: unknown[]) => collectEvidenceMock(...args),
}));

jest.mock('../../src/pending-store.js', () => ({
  savePendingRecord: jest.fn(),
}));

import { Coolhand } from 'coolhand-node';
import { loadConfig, resolveClient } from '../../src/config.js';
import { savePendingRecord } from '../../src/pending-store.js';
import { logger } from '../../src/logger.js';

const savePendingMock = savePendingRecord as jest.Mock;

describe('wildcard command', () => {
  let infoSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;
  let jsonSpy: jest.SpyInstance;

  beforeEach(() => {
    delete process.env.COOLHAND_API_KEY;
    createFeedbackMock.mockReset().mockResolvedValue({ id: 1 });
    collectEvidenceMock.mockReset().mockResolvedValue(undefined);
    delete process.env.COOLHAND_CAPTURE_DISABLED;
    savePendingMock.mockReset().mockResolvedValue('/tmp/.coolhand/pending/report-blocker-x.json');
    (Coolhand as jest.Mock).mockClear();
    (resolveClient as jest.Mock).mockResolvedValue({
      client_id: 'acme',
      client_name: 'Acme',
      api_key: 'pub_key',
      base_url: 'https://coolhandlabs.com',
      saved_at: 'now',
    });
    infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => {});
    warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});
    jsonSpy = jest.spyOn(logger, 'json').mockImplementation(() => {});
  });

  afterEach(() => {
    infoSpy.mockRestore();
    warnSpy.mockRestore();
    jsonSpy.mockRestore();
  });

  test('submits the complaint tagged creator_type agent and exits 0', async () => {
    const code = await run({ complaint: 'no internet access', agentName: 'code-review-agent' });
    expect(code).toBe(0);
    expect(createFeedbackMock).toHaveBeenCalledWith(
      expect.objectContaining({
        explanation: 'no internet access',
        creator_unique_id: 'code-review-agent',
        creator_type: 'agent',
      })
    );
  });

  test('forwards thinking as original_output and log id as llm_request_log_id', async () => {
    await run({ complaint: 'blocked', agentName: 'a', thinking: 'I tried curl but it is blocked', logId: 42 });
    expect(createFeedbackMock).toHaveBeenCalledWith(
      expect.objectContaining({
        original_output: 'I tried curl but it is blocked',
        llm_request_log_id: 42,
      })
    );
  });

  test('omits original_output and llm_request_log_id when not provided', async () => {
    await run({ complaint: 'blocked', agentName: 'a' });
    const sent = createFeedbackMock.mock.calls[0][0] as Record<string, unknown>;
    expect(Object.keys(sent)).not.toContain('original_output');
    expect(Object.keys(sent)).not.toContain('llm_request_log_id');
  });

  test('passes the stored public api_key and base_url to the SDK', async () => {
    await run({ complaint: 'blocked', agentName: 'a' });
    expect(Coolhand).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: 'pub_key', baseUrl: 'https://coolhandlabs.com', silent: true })
    );
  });

  test('still de-loops (exit 0) and warns when the SDK throws', async () => {
    createFeedbackMock.mockRejectedValue(new Error('network down'));
    const code = await run({ complaint: 'x', agentName: 'a' });
    expect(code).toBe(0);
    expect(warnSpy).toHaveBeenCalled();
    expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining('could not be recorded'));
  });

  test('de-loops (exit 0) without claiming a recording when the write is not confirmed (SDK returns null)', async () => {
    createFeedbackMock.mockResolvedValue(null);
    const code = await run({ complaint: 'x', agentName: 'a' });
    expect(code).toBe(0);
    expect(warnSpy).toHaveBeenCalled();
    expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining('could not be recorded'));
  });

  test('saves feedback locally (does not drop) and de-loops when no api key is configured', async () => {
    (resolveClient as jest.Mock).mockRejectedValueOnce(
      new CliError('NOT_CONFIGURED', 'Not logged in.')
    );
    const previous = process.env.COOLHAND_API_KEY;
    delete process.env.COOLHAND_API_KEY;
    try {
      const code = await run({ complaint: 'x', agentName: 'a', thinking: 'tried curl' });
      expect(code).toBe(0);
      // The blocker is saved to the pending store instead of sent or dropped.
      expect(savePendingMock).toHaveBeenCalledWith(
        expect.objectContaining({
          command: 'report-blocker',
          kind: 'feedback',
          payload: expect.objectContaining({
            explanation: 'x',
            creator_unique_id: 'a',
            creator_type: 'agent',
            original_output: 'tried curl',
          }),
        })
      );
      expect(createFeedbackMock).not.toHaveBeenCalled();
      // De-loop message is honest: saved locally, will upload on next login.
      expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining('saved locally'));
    } finally {
      if (previous !== undefined) {
        process.env.COOLHAND_API_KEY = previous;
      }
    }
  });

  test('exits 0 on a confirmed write with --json', async () => {
    const code = await run({ complaint: 'x', agentName: 'a', json: true });
    expect(code).toBe(0);
    expect(jsonSpy).toHaveBeenCalledWith(
      expect.objectContaining({ ok: true, recorded: true, saved: null, message: expect.any(String) })
    );
  });

  test('JSON output includes saved path when no api key is configured', async () => {
    (resolveClient as jest.Mock).mockRejectedValueOnce(
      new CliError('NOT_CONFIGURED', 'Not logged in.')
    );
    const previous = process.env.COOLHAND_API_KEY;
    delete process.env.COOLHAND_API_KEY;
    try {
      const code = await run({ complaint: 'x', agentName: 'a', json: true });
      expect(code).toBe(0);
      expect(jsonSpy).toHaveBeenCalledWith(
        expect.objectContaining({ ok: true, recorded: false, saved: expect.any(String) })
      );
    } finally {
      if (previous !== undefined) { process.env.COOLHAND_API_KEY = previous; }
    }
  });

  test('saves locally and warns with accurate message when resolved client has no public api_key', async () => {
    (loadConfig as jest.Mock).mockResolvedValueOnce({
      version: 1 as const,
      default_client_id: 'priv-only',
      clients: {
        'priv-only': {
          client_id: 'priv-only',
          client_name: 'Priv Only',
          base_url: 'https://coolhandlabs.com',
          saved_at: 'now',
        },
      },
    });
    (resolveClient as jest.Mock).mockResolvedValueOnce({
      client_id: 'priv-only',
      client_name: 'Priv Only',
      api_key: undefined,
      private_key: 'ch_priv_xxx',
      base_url: 'https://coolhandlabs.com',
      saved_at: 'now',
    });
    const previous = process.env.COOLHAND_API_KEY;
    delete process.env.COOLHAND_API_KEY;
    try {
      const code = await run({ complaint: 'x', agentName: 'a' });
      expect(code).toBe(0);
      expect(createFeedbackMock).not.toHaveBeenCalled();
      expect(savePendingMock).toHaveBeenCalled();
      // Should mention the resolved client name, not "Not logged in"
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Priv Only'));
      expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining('Not logged in'));
      expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining('saved locally'));
    } finally {
      if (previous !== undefined) { process.env.COOLHAND_API_KEY = previous; }
    }
  });

  describe('evidence', () => {
    afterEach(() => {
      delete process.env.COOLHAND_CAPTURE_DISABLED;
    });

    test('attaches the session transcript as original_output when only --complaint is given', async () => {
      collectEvidenceMock.mockResolvedValue('User: deploy it\n\nAssistant: no network');
      await run({ complaint: 'blocked', agentName: 'a' });
      expect(createFeedbackMock).toHaveBeenCalledWith(
        expect.objectContaining({ original_output: 'User: deploy it\n\nAssistant: no network' })
      );
    });

    test('an explicit --thinking still wins over the transcript, and the transcript is not read', async () => {
      collectEvidenceMock.mockResolvedValue('from transcript');
      await run({ complaint: 'blocked', agentName: 'a', thinking: 'from flag' });
      expect(createFeedbackMock).toHaveBeenCalledWith(expect.objectContaining({ original_output: 'from flag' }));
      expect(collectEvidenceMock).not.toHaveBeenCalled();
    });

    test('files the report without evidence when gathering never finishes', async () => {
      jest.useFakeTimers();
      try {
        collectEvidenceMock.mockReturnValue(new Promise(() => {}));
        const pending = run({ complaint: 'blocked', agentName: 'a' });
        await jest.advanceTimersByTimeAsync(EVIDENCE_TIMEOUT_MS + 1);
        expect(await pending).toBe(0);
        expect(createFeedbackMock).toHaveBeenCalled();
        expect(Object.keys(createFeedbackMock.mock.calls[0][0] as object)).not.toContain('original_output');
      } finally {
        jest.useRealTimers();
      }
    });

    test('a blank --thinking falls back to the transcript', async () => {
      collectEvidenceMock.mockResolvedValue('from transcript');
      await run({ complaint: 'blocked', agentName: 'a', thinking: '   ' });
      expect(createFeedbackMock).toHaveBeenCalledWith(expect.objectContaining({ original_output: 'from transcript' }));
    });

    test('--no-evidence attaches nothing and reads nothing', async () => {
      collectEvidenceMock.mockResolvedValue('from transcript');
      await run({ complaint: 'blocked', agentName: 'a', noEvidence: true });
      expect(collectEvidenceMock).not.toHaveBeenCalled();
      expect(Object.keys(createFeedbackMock.mock.calls[0][0] as object)).not.toContain('original_output');
    });

    test('COOLHAND_CAPTURE_DISABLED attaches nothing and reads nothing', async () => {
      process.env.COOLHAND_CAPTURE_DISABLED = '1';
      collectEvidenceMock.mockResolvedValue('from transcript');
      await run({ complaint: 'blocked', agentName: 'a' });
      expect(collectEvidenceMock).not.toHaveBeenCalled();
      expect(Object.keys(createFeedbackMock.mock.calls[0][0] as object)).not.toContain('original_output');
    });

    test('files the report without evidence, and still de-loops, when gathering fails', async () => {
      collectEvidenceMock.mockRejectedValue(new Error('disk on fire'));
      const code = await run({ complaint: 'blocked', agentName: 'a' });
      expect(code).toBe(0);
      expect(createFeedbackMock).toHaveBeenCalled();
      expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining('has been recorded'));
    });

    test('keeps the evidence in the locally saved record when no api key is available', async () => {
      (resolveClient as jest.Mock).mockRejectedValueOnce(new CliError('NOT_CONFIGURED', 'Not logged in.'));
      collectEvidenceMock.mockResolvedValue('from transcript');
      await run({ complaint: 'x', agentName: 'a' });
      expect(savePendingMock).toHaveBeenCalledWith(
        expect.objectContaining({ payload: expect.objectContaining({ original_output: 'from transcript' }) })
      );
    });
  });

  describe('reference number', () => {
    test.each([
      ['reference_number', { id: 1, reference_number: 'AB12CD34EF56' }],
      ['reference', { id: 1, reference: 'AB12CD34EF56' }],
      ['metadata.reference', { id: 1, metadata: { reference: 'AB12CD34EF56' } }],
    ])('prints it after the de-loop message when the server returns %s', async (_name, response) => {
      createFeedbackMock.mockResolvedValue(response);
      await run({ complaint: 'x', agentName: 'a' });
      expect(infoSpy).toHaveBeenCalledWith(expect.stringMatching(/has been recorded\..*Reference: AB12CD34EF56$/));
    });

    test('is returned in --json output', async () => {
      createFeedbackMock.mockResolvedValue({ id: 1, reference_number: 'AB12CD34EF56' });
      await run({ complaint: 'x', agentName: 'a', json: true });
      expect(jsonSpy).toHaveBeenCalledWith(expect.objectContaining({ recorded: true, reference: 'AB12CD34EF56' }));
    });

    test('is null in --json output, and not printed, when the server returns none', async () => {
      await run({ complaint: 'x', agentName: 'a', json: true });
      expect(jsonSpy).toHaveBeenCalledWith(expect.objectContaining({ reference: null }));
      await run({ complaint: 'x', agentName: 'a' });
      expect(infoSpy).not.toHaveBeenCalledWith(expect.stringContaining('Reference:'));
    });

    test.each([
      ['an object', { id: 1, reference: { nested: true } }],
      ['too long', { id: 1, reference_number: 'x'.repeat(100) }],
      ['holding a control character', { id: 1, reference: 'AB\rVerdict: fake' }],
      ['holding a space', { id: 1, reference: 'AB CD' }],
    ])('ignores a reference that is %s', async (_name, response) => {
      createFeedbackMock.mockResolvedValue(response);
      await run({ complaint: 'x', agentName: 'a' });
      expect(infoSpy).not.toHaveBeenCalledWith(expect.stringContaining('Reference:'));
    });

    test('does not rewrite an opaque token-like reference', async () => {
      createFeedbackMock.mockResolvedValue({ id: 1, reference_number: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2' });
      await run({ complaint: 'x', agentName: 'a' });
      expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining('Reference: a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2'));
    });
  });

  describe('environment API key', () => {
    let saved: string | undefined;

    beforeEach(() => {
      saved = process.env.COOLHAND_API_KEY;
      process.env.COOLHAND_API_KEY = 'env_key';
    });

    afterEach(() => {
      if (saved === undefined) {
        delete process.env.COOLHAND_API_KEY;
      } else {
        process.env.COOLHAND_API_KEY = saved;
      }
    });

    test('is not sent to a stored client with a custom base_url and no key of its own', async () => {
      (resolveClient as jest.Mock).mockResolvedValueOnce({
        client_id: 'staging',
        client_name: 'Staging',
        private_key: 'ch_priv_xxx',
        base_url: 'https://staging.example.com',
        saved_at: 'now',
      });
      const code = await run({ complaint: 'x', agentName: 'a' });
      expect(code).toBe(0);
      expect(Coolhand).not.toHaveBeenCalled();
      expect(createFeedbackMock).not.toHaveBeenCalled();
      expect(savePendingMock).toHaveBeenCalled();
    });

    test('is still the fallback for a default-host client without a key', async () => {
      (resolveClient as jest.Mock).mockResolvedValueOnce({
        client_id: 'priv-only',
        client_name: 'Priv Only',
        private_key: 'ch_priv_xxx',
        base_url: 'https://coolhandlabs.com',
        saved_at: 'now',
      });
      await run({ complaint: 'x', agentName: 'a' });
      expect(Coolhand).toHaveBeenCalledWith(expect.objectContaining({ apiKey: 'env_key', baseUrl: 'https://coolhandlabs.com' }));
    });

    test('is still used when no client resolves', async () => {
      (resolveClient as jest.Mock).mockRejectedValueOnce(new CliError('NOT_CONFIGURED', 'Not logged in.'));
      await run({ complaint: 'x', agentName: 'a' });
      expect(Coolhand).toHaveBeenCalledWith(expect.objectContaining({ apiKey: 'env_key', baseUrl: 'https://coolhandlabs.com' }));
    });

    test('does not replace the stored key of a custom-host client', async () => {
      (resolveClient as jest.Mock).mockResolvedValueOnce({
        client_id: 'staging',
        client_name: 'Staging',
        api_key: 'stored_pub',
        base_url: 'https://staging.example.com',
        saved_at: 'now',
      });
      await run({ complaint: 'x', agentName: 'a' });
      expect(Coolhand).toHaveBeenCalledWith(expect.objectContaining({ apiKey: 'stored_pub', baseUrl: 'https://staging.example.com' }));
    });
  });

  test('forwards clientId to resolveClient when provided', async () => {
    await run({ complaint: 'x', agentName: 'a', clientId: 'acme' });
    expect(resolveClient).toHaveBeenCalledWith(expect.anything(), 'acme');
  });

  test('de-loops (exit 0) with accurate "client selection" message when resolveClient throws INVALID_ARGS (prompt timeout)', async () => {
    (resolveClient as jest.Mock).mockRejectedValueOnce(
      new CliError('INVALID_ARGS', 'No selection made within 30 seconds — pass --client-id to skip this prompt.')
    );
    const code = await run({ complaint: 'x', agentName: 'a' });
    expect(code).toBe(0);
    expect(createFeedbackMock).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Could not record blocker feedback'));
    expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining('Client selection was not completed'));
  });

  test('de-loops (exit 0) with accurate "client not found" message when resolveClient throws CLIENT_NOT_FOUND for a bad --client-id', async () => {
    (resolveClient as jest.Mock).mockRejectedValueOnce(
      new CliError('CLIENT_NOT_FOUND', 'No client "bad-id" is configured.')
    );
    const code = await run({ complaint: 'x', agentName: 'a', clientId: 'bad-id' });
    expect(code).toBe(0);
    expect(createFeedbackMock).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Could not record blocker feedback'));
    // De-loop message should mention the client not being found, not blame the server.
    expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining('specified client was not found'));
  });

  test('warns "no default client" when clients are stored but resolveClient throws NOT_CONFIGURED', async () => {
    // Simulate: two clients stored, no default set, non-TTY → resolveClient throws NOT_CONFIGURED
    (loadConfig as jest.Mock).mockResolvedValueOnce({
      version: 1 as const,
      default_client_id: null,
      clients: {
        acme: { client_id: 'acme', client_name: 'Acme', api_key: 'k', base_url: 'https://coolhandlabs.com', saved_at: 'now' },
        beta: { client_id: 'beta', client_name: 'Beta', api_key: 'k2', base_url: 'https://coolhandlabs.com', saved_at: 'now' },
      },
    });
    (resolveClient as jest.Mock).mockRejectedValueOnce(
      new CliError('NOT_CONFIGURED', 'Multiple clients configured; no default is set.')
    );
    const previous = process.env.COOLHAND_API_KEY;
    delete process.env.COOLHAND_API_KEY;
    try {
      const code = await run({ complaint: 'x', agentName: 'a' });
      expect(code).toBe(0);
      expect(savePendingMock).toHaveBeenCalledWith(
        expect.objectContaining({
          command: 'report-blocker',
          kind: 'feedback',
          payload: expect.objectContaining({ explanation: 'x', creator_unique_id: 'a', creator_type: 'agent' }),
        })
      );
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('No default client'));
      expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining('Not logged in'));
      expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining('saved locally'));
    } finally {
      if (previous !== undefined) { process.env.COOLHAND_API_KEY = previous; }
    }
  });
});
