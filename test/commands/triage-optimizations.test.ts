import { run } from '../../src/commands/triage-optimizations.js';
import { stripRemoteCredentials } from '../../src/commands/optimization-repo.js';
import { CliError } from '../../src/errors.js';
import { logger } from '../../src/logger.js';

jest.mock('../../src/commands/mcp-call.js', () => ({
  mcpCall: jest.fn(),
}));
import { mcpCall } from '../../src/commands/mcp-call.js';

jest.mock('../../src/hooks/identity.js', () => ({
  findOnPath: jest.fn(async () => '/usr/bin/git'),
}));

jest.mock('child_process', () => ({
  execFile: jest.fn(),
}));
import { execFile } from 'child_process';

const triage = {
  optimizations: [
    { id: 'opt-1', title: 'Cache the system prompt', impact: 'high_impact', complexity: 'low_complexity' },
    {
      id: 'opt-2',
      title: 'Trim retries',
      impact: 'medium_impact',
      assignment: {
        assigned_to: { name: 'Dev Agent', type: 'agent' },
        assigned_at: '2026-11-20T10:00:00Z',
        days_ago: 12,
        stale: true,
        work_item_url: 'https://example.com/issues/9',
      },
    },
    {
      id: 'opt-3',
      title: 'Batch embeddings',
      assignment: { assigned_to: { name: 'Sam', type: 'user' }, days_ago: 1, stale: false },
    },
  ],
  total_count: 14,
  returned: 3,
  filters_applied: { sort: 'impact_complexity', limit: 10 },
};

function mockOrigin(result: { err?: Error; stdout?: string }): void {
  (execFile as unknown as jest.Mock).mockImplementation((_cmd, _args, _opts, cb) => {
    cb(result.err ?? null, result.stdout ?? '');
  });
}

describe('triage-optimizations command', () => {
  beforeEach(() => {
    (mcpCall as jest.Mock).mockReset().mockResolvedValue(triage);
    (execFile as unknown as jest.Mock).mockReset();
  });

  test('calls triage_optimizations with no args by default', async () => {
    const code = await run({});
    expect(code).toBe(0);
    expect(mcpCall).toHaveBeenCalledWith('triage_optimizations', {}, { clientId: undefined });
  });

  test('sends limit and repo', async () => {
    await run({ limit: 5, repo: 'git@github.com:acme/app.git', clientId: 'acme' });
    expect(mcpCall).toHaveBeenCalledWith(
      'triage_optimizations',
      { limit: 5, repo: 'git@github.com:acme/app.git', include_unmapped: true },
      { clientId: 'acme' }
    );
  });

  test('--repo-auto reads git remote get-url origin and sends it as repo', async () => {
    mockOrigin({ stdout: 'https://github.com/acme/app.git\n' });
    await run({ repoAuto: true });
    expect((execFile as unknown as jest.Mock).mock.calls[0].slice(0, 2)).toEqual(['/usr/bin/git', ['remote', 'get-url', 'origin']]);
    expect(mcpCall).toHaveBeenCalledWith(
      'triage_optimizations',
      { repo: 'https://github.com/acme/app.git', include_unmapped: true },
      { clientId: undefined }
    );
  });

  test('credentials embedded in the remote are never sent to the server', async () => {
    mockOrigin({ stdout: 'https://x-access-token:secret@github.com/acme/app.git\n' });
    await run({ repoAuto: true });
    await run({ repo: 'https://user:pw@example.com/acme/app.git' });
    expect((mcpCall as jest.Mock).mock.calls.map((c) => (c[1] as { repo: string }).repo)).toEqual([
      'https://github.com/acme/app.git',
      'https://example.com/acme/app.git',
    ]);
  });

  test('stripRemoteCredentials only rewrites scheme-style remotes', () => {
    expect(stripRemoteCredentials('ssh://git@github.com/acme/app.git')).toBe('ssh://github.com/acme/app.git');
    expect(stripRemoteCredentials('https://user:p@ss@github.com/acme/app.git')).toBe('https://github.com/acme/app.git');
    expect(stripRemoteCredentials('git@github.com:acme/app.git')).toBe('git@github.com:acme/app.git');
    expect(stripRemoteCredentials('https://github.com/acme/app.git')).toBe('https://github.com/acme/app.git');
  });

  test('--repo-auto fails with a clear error (and no server call) outside a git repo with an origin', async () => {
    mockOrigin({ err: new Error('fatal: No such remote') });
    const spy = jest.spyOn(logger, 'json').mockImplementation(() => undefined);
    const code = await run({ repoAuto: true, json: true });
    expect(code).not.toBe(0);
    expect(mcpCall).not.toHaveBeenCalled();
    expect(spy).toHaveBeenCalledWith({ ok: false, error: 'INVALID_ARGS', message: expect.stringContaining('--repo-auto') });
    spy.mockRestore();
  });

  test('--json envelope lists stale ids and tells agents to review stale assignments first', async () => {
    const spy = jest.spyOn(logger, 'json').mockImplementation(() => undefined);
    const code = await run({ json: true });
    expect(code).toBe(0);
    const payload = spy.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.ok).toBe(true);
    expect(payload.result).toBe(triage);
    expect(payload.stale_ids).toEqual(['opt-2']);
    expect(payload.guidance).toMatch(/Review stale assignments first/);
    expect(payload.guidance).toMatch(/claim-optimization/);
    expect(payload.guidance).toMatch(/complete-optimization/);
    expect(payload.guidance).toMatch(/close-optimization/);
    spy.mockRestore();
  });

  test('--json envelope has an empty stale_ids list when nothing is stale', async () => {
    (mcpCall as jest.Mock).mockResolvedValue({ optimizations: [triage.optimizations[0]], total_count: 1, returned: 1 });
    const spy = jest.spyOn(logger, 'json').mockImplementation(() => undefined);
    await run({ json: true });
    expect((spy.mock.calls[0][0] as Record<string, unknown>).stale_ids).toEqual([]);
    spy.mockRestore();
  });

  test('text output shows each assignment, marks stale ones and leads with the review guidance', async () => {
    const spy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    await run({});
    const out = spy.mock.calls.map(([msg]) => msg as string);
    expect(out[0]).toMatch(/1 stale assignment\. Review stale assignments first/);
    expect(out).toContain('opt-1  Cache the system prompt  (high_impact, low_complexity)');
    expect(out).toContain('    assigned to Dev Agent 12 days ago [STALE] (work item: https://example.com/issues/9)');
    expect(out).toContain('    assigned to Sam 1 day ago');
    expect(out.join('\n')).toContain('Showing 3 of 14.');
    spy.mockRestore();
  });

  test('text output has no stale warning when nothing is stale', async () => {
    (mcpCall as jest.Mock).mockResolvedValue({ optimizations: [triage.optimizations[0]], total_count: 1, returned: 1 });
    const spy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    await run({});
    expect(spy.mock.calls.map(([msg]) => msg as string).join('\n')).not.toMatch(/stale/i);
    spy.mockRestore();
  });

  test('says so when there is nothing to triage', async () => {
    (mcpCall as jest.Mock).mockResolvedValue({ optimizations: [], total_count: 0, returned: 0 });
    const spy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    const code = await run({});
    expect(code).toBe(0);
    expect(spy).toHaveBeenCalledWith('No optimizations to triage.');
    spy.mockRestore();
  });

  test('a server error exits non-zero with an error envelope', async () => {
    (mcpCall as jest.Mock).mockRejectedValue(new CliError('MCP_ERROR', 'Client not found'));
    const spy = jest.spyOn(logger, 'json').mockImplementation(() => undefined);
    const code = await run({ json: true });
    expect(code).not.toBe(0);
    expect(spy).toHaveBeenCalledWith({ ok: false, error: 'MCP_ERROR', message: 'Client not found' });
    spy.mockRestore();
  });

  test('sends no include_unmapped without a repo flag', async () => {
    await run({ limit: 5 });
    expect((mcpCall as jest.Mock).mock.calls[0][1]).toEqual({ limit: 5 });
  });

  describe('repo matching', () => {
    const matched = {
      optimizations: [
        { id: 'opt-1', title: 'Cache the system prompt', impact: 'high_impact', repo_match: 'mapped' },
        { id: 'opt-2', title: 'Trim retries', repo_match: 'unmapped' },
      ],
      total_count: 2,
      returned: 2,
    };

    beforeEach(() => {
      (mcpCall as jest.Mock).mockResolvedValue(matched);
    });

    test('text output marks unmapped items and leads with a hint on how to map them', async () => {
      const spy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
      await run({ repo: 'git@github.com:acme/app.git' });
      const out = spy.mock.calls.map(([msg]) => msg as string);
      expect(out[0]).toMatch(/not yet matched to a repo.*--repo-auto.*teaches Coolhand which repo/);
      expect(out).toContain('opt-1  Cache the system prompt  (high_impact)');
      expect(out).toContain('opt-2  Trim retries  (not yet matched to a repo)');
      spy.mockRestore();
    });

    test('text output has no marker or hint when every item is mapped', async () => {
      (mcpCall as jest.Mock).mockResolvedValue({ optimizations: [matched.optimizations[0]], total_count: 1, returned: 1 });
      const spy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
      await run({ repo: 'git@github.com:acme/app.git' });
      const out = spy.mock.calls.map(([msg]) => msg as string).join('\n');
      expect(out).not.toMatch(/not yet matched/);
      spy.mockRestore();
    });

    test('--json keeps repo_match on each item and lists the unmapped ids', async () => {
      const spy = jest.spyOn(logger, 'json').mockImplementation(() => undefined);
      await run({ repo: 'git@github.com:acme/app.git', json: true });
      const payload = spy.mock.calls[0][0] as Record<string, unknown>;
      expect(payload.result).toBe(matched);
      expect(payload.unmapped_ids).toEqual(['opt-2']);
      spy.mockRestore();
    });

    test('the next-step hint repeats the repo flag so the claim maps the optimization', async () => {
      const spy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
      await run({ repo: 'git@github.com:acme/app.git' });
      await run({});
      const next = spy.mock.calls.map(([m]) => m as string).filter((m) => m.startsWith('Next:'));
      expect(next[0]).toContain("claim-optimization <id> --repo 'git@github.com:acme/app.git' before");
      expect(next[1]).toContain('claim-optimization <id> before');
      spy.mockRestore();
    });

    test('an older server that rejects include_unmapped is retried once without it', async () => {
      (mcpCall as jest.Mock)
        .mockRejectedValueOnce(new CliError('MCP_ERROR', 'MCP error: Internal error'))
        .mockResolvedValueOnce(triage);
      const code = await run({ repo: 'git@github.com:acme/app.git', clientId: 'acme' });
      expect(code).toBe(0);
      expect((mcpCall as jest.Mock).mock.calls).toEqual([
        ['triage_optimizations', { repo: 'git@github.com:acme/app.git', include_unmapped: true }, { clientId: 'acme' }],
        ['triage_optimizations', { repo: 'git@github.com:acme/app.git' }, { clientId: 'acme' }],
      ]);
    });

    test('after the retry the output says unmapped items could not be listed, and --json flags it', async () => {
      (mcpCall as jest.Mock)
        .mockRejectedValueOnce(new CliError('MCP_ERROR', 'MCP error: Internal error'))
        .mockResolvedValueOnce(triage)
        .mockRejectedValueOnce(new CliError('MCP_ERROR', 'MCP error: Internal error'))
        .mockResolvedValueOnce(triage);
      const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
      await run({ repo: 'git@github.com:acme/app.git' });
      expect(info.mock.calls.map(([m]) => m as string).join('\n')).toMatch(/cannot list optimizations that are not yet matched/);
      info.mockRestore();
      const json = jest.spyOn(logger, 'json').mockImplementation(() => undefined);
      await run({ repo: 'git@github.com:acme/app.git', json: true });
      expect(json.mock.calls[0][0]).toEqual(expect.objectContaining({ unmapped_supported: false, unmapped_ids: [] }));
      json.mockRestore();
    });

    test('the unsupported note says how many unmapped items were left out when the server reports it', async () => {
      (mcpCall as jest.Mock)
        .mockRejectedValueOnce(new CliError('MCP_ERROR', 'MCP error: Internal error'))
        .mockResolvedValueOnce({ ...triage, unmapped_count: 4 });
      const spy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
      await run({ repo: 'git@github.com:acme/app.git' });
      expect(spy.mock.calls.map(([m]) => m as string).join('\n')).toMatch(/only matched ones are shown \(4 not yet matched were left out\)\./);
      spy.mockRestore();
    });

    test('a successful repo call has no unmapped_supported key', async () => {
      const spy = jest.spyOn(logger, 'json').mockImplementation(() => undefined);
      await run({ repo: 'git@github.com:acme/app.git', json: true });
      expect(spy.mock.calls[0][0]).not.toHaveProperty('unmapped_supported');
      spy.mockRestore();
    });

    test('a failing retry exits non-zero without the unsupported note', async () => {
      (mcpCall as jest.Mock)
        .mockRejectedValueOnce(new CliError('MCP_ERROR', 'MCP error: Internal error'))
        .mockRejectedValueOnce(new CliError('MCP_ERROR', 'Not authorized'));
      const spy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
      const code = await run({ repo: 'git@github.com:acme/app.git' });
      expect(code).not.toBe(0);
      const out = spy.mock.calls.map(([m]) => m as string).join('\n');
      expect(out).toContain('Not authorized');
      expect(out).not.toMatch(/cannot list/);
      spy.mockRestore();
    });

    test('a tool-level error that merely mentions an internal error is not retried', async () => {
      (mcpCall as jest.Mock).mockRejectedValue(new CliError('MCP_ERROR', 'An internal error occurred'));
      const spy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
      await run({ repo: 'git@github.com:acme/app.git' });
      expect(mcpCall).toHaveBeenCalledTimes(1);
      spy.mockRestore();
    });

    test('without a repo flag --json has an empty unmapped_ids and no unmapped_supported', async () => {
      (mcpCall as jest.Mock).mockResolvedValue(triage);
      const spy = jest.spyOn(logger, 'json').mockImplementation(() => undefined);
      await run({ json: true });
      const payload = spy.mock.calls[0][0] as Record<string, unknown>;
      expect(payload.unmapped_ids).toEqual([]);
      expect(payload).not.toHaveProperty('unmapped_supported');
      spy.mockRestore();
    });

    test('other server errors are not retried', async () => {
      (mcpCall as jest.Mock).mockRejectedValue(new CliError('MCP_ERROR', 'Optimization not found'));
      const spy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
      const code = await run({ repo: 'git@github.com:acme/app.git' });
      expect(code).not.toBe(0);
      expect(mcpCall).toHaveBeenCalledTimes(1);
      spy.mockRestore();
    });

    test('a failure that persists after the retry is reported', async () => {
      (mcpCall as jest.Mock).mockRejectedValue(new CliError('MCP_ERROR', 'MCP error: Internal error'));
      const spy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
      const code = await run({ repo: 'git@github.com:acme/app.git' });
      expect(code).not.toBe(0);
      expect(mcpCall).toHaveBeenCalledTimes(2);
      spy.mockRestore();
    });
  });
});
