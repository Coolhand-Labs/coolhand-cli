import { CliError } from '../../src/errors.js';
import { mcpCallWithRepo, repoFlagHint, resolveRepo } from '../../src/commands/optimization-repo.js';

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

function mockOrigin(result: { err?: Error; stdout?: string }): void {
  (execFile as unknown as jest.Mock).mockImplementation((_cmd, _args, _opts, cb) => {
    cb(result.err ?? null, result.stdout ?? '');
  });
}

describe('optimization repo helpers', () => {
  beforeEach(() => {
    (mcpCall as jest.Mock).mockReset();
    (execFile as unknown as jest.Mock).mockReset();
  });

  test('repoFlagHint repeats the flag, escaping quotes, and is empty without a repo', () => {
    expect(repoFlagHint({ repoAuto: true }, 'x')).toBe(' --repo-auto');
    expect(repoFlagHint({ repo: "a'b" }, "a'b")).toBe(" --repo 'a'\\''b'");
    expect(repoFlagHint({}, undefined)).toBe('');
  });

  test('resolveRepo returns undefined, and does not run git, when neither flag is given', async () => {
    expect(await resolveRepo({})).toBeUndefined();
    expect(execFile).not.toHaveBeenCalled();
  });

  test('resolveRepo strips credentials from --repo', async () => {
    expect(await resolveRepo({ repo: 'https://user:pw@example.com/acme/app.git' })).toBe('https://example.com/acme/app.git');
  });

  test('resolveRepo reads git remote get-url origin for --repo-auto and strips credentials', async () => {
    mockOrigin({ stdout: 'https://x-access-token:secret@github.com/acme/app.git\n' });
    expect(await resolveRepo({ repoAuto: true })).toBe('https://github.com/acme/app.git');
    expect((execFile as unknown as jest.Mock).mock.calls[0].slice(0, 2)).toEqual(['/usr/bin/git', ['remote', 'get-url', 'origin']]);
  });

  test('resolveRepo rejects --repo-auto when git is not on PATH, instead of running a bare "git"', async () => {
    const { findOnPath } = jest.requireMock('../../src/hooks/identity.js') as { findOnPath: jest.Mock };
    findOnPath.mockResolvedValueOnce(undefined);
    await expect(resolveRepo({ repoAuto: true })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    expect(execFile).not.toHaveBeenCalled();
  });

  test('resolveRepo drops a query string or fragment that could carry a token', async () => {
    expect(await resolveRepo({ repo: 'https://example.com/acme/app.git?token=abc#frag' })).toBe('https://example.com/acme/app.git');
  });

  test('resolveRepo rejects --repo-auto when there is no origin', async () => {
    mockOrigin({ err: new Error('fatal: No such remote') });
    await expect(resolveRepo({ repoAuto: true })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
  });

  test('mcpCallWithRepo passes the call through unchanged', async () => {
    (mcpCall as jest.Mock).mockResolvedValue({ ok: true });
    expect(await mcpCallWithRepo('claim_optimization', { id: 'o', repo: 'r' }, 'acme')).toEqual({ ok: true });
    expect(mcpCall).toHaveBeenCalledWith('claim_optimization', { id: 'o', repo: 'r' }, { clientId: 'acme' });
  });

  test('mcpCallWithRepo points at an older server when a call with a repo fails with a generic error', async () => {
    (mcpCall as jest.Mock).mockRejectedValue(new CliError('MCP_ERROR', 'MCP error: Internal error'));
    await expect(mcpCallWithRepo('claim_optimization', { id: 'o', repo: 'r' }, undefined)).rejects.toThrow(
      /predates repository mapping.*without --repo/
    );
    expect(mcpCall).toHaveBeenCalledTimes(1);
  });

  test('mcpCallWithRepo does not blame an older server for an error that only mentions an internal error', async () => {
    (mcpCall as jest.Mock).mockRejectedValue(new CliError('MCP_ERROR', 'An internal error occurred'));
    await expect(mcpCallWithRepo('claim_optimization', { id: 'o', repo: 'r' }, undefined)).rejects.toThrow(/^An internal error occurred$/);
  });

  test('mcpCallWithRepo leaves other errors, and errors without a repo, alone', async () => {
    (mcpCall as jest.Mock).mockRejectedValue(new CliError('MCP_ERROR', 'Optimization not found'));
    await expect(mcpCallWithRepo('claim_optimization', { id: 'o', repo: 'r' }, undefined)).rejects.toThrow(/^Optimization not found$/);
    (mcpCall as jest.Mock).mockRejectedValue(new CliError('MCP_ERROR', 'MCP error: Internal error'));
    await expect(mcpCallWithRepo('claim_optimization', { id: 'o' }, undefined)).rejects.toThrow(/^MCP error: Internal error$/);
  });
});
