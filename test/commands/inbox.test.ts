import { promises as fs, readFileSync } from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import {
  INBOX_REFRESH_AFTER_MS,
  INBOX_REQUEST_TIMEOUT_MS,
  INBOX_SHOW_FOR_MS,
  inboxLine,
  normalizeRepoRemote,
  parseInboxArgs,
  refresh,
  run,
  runInboxCommand,
  type InboxCounts,
  type InboxDeps,
} from '../../src/commands/inbox.js';
import { saveConfig } from '../../src/config.js';
import { turnsDir } from '../../src/hooks/turn-state.js';
import { logger } from '../../src/logger.js';
import { createTmpHome, TmpHome } from '../helpers/tmp-home.js';

const REPO = 'github.com/acme/api';
const NOW = Date.parse('2026-12-02T10:00:00Z');
const counts = (over: Partial<InboxCounts> = {}): InboxCounts => ({ matching: 2, high_impact: 1, unmapped: 0, stale_assigned: 0, ...over });

let home: TmpHome;
let printed: string[];
let spawned: Array<{ args: string[]; opts: Record<string, unknown> }>;
let unref: jest.Mock;
let clock: number;

const fakeSpawn = ((_cmd: string, args: string[], opts: Record<string, unknown>) => {
  spawned.push({ args, opts });
  return { on: jest.fn(), unref };
}) as unknown as InboxDeps['spawnFn'];

function deps(over: InboxDeps = {}): InboxDeps {
  return {
    now: () => clock,
    spawnFn: fakeSpawn,
    gitRemote: async () => 'git@github.com:acme/api.git',
    write: (text) => printed.push(text),
    ...over,
  };
}

const ACME_SCOPE = 'https://coolhand.example\nacme';

function cacheFile(repo = REPO, scope = ACME_SCOPE): string {
  return path.join(home.dir, 'cache', 'inbox', `${createHash('sha256').update(`${scope}\n${repo}`).digest('hex').slice(0, 32)}.json`);
}

/** `fetchedAgoMs` defaults to `checkedAgoMs`: the answer arrived when the last check finished. */
async function seedCache(entry: { checkedAgoMs: number; fetchedAgoMs?: number; counts?: InboxCounts }, repo = REPO, scope = ACME_SCOPE): Promise<void> {
  await fs.mkdir(path.dirname(cacheFile(repo, scope)), { recursive: true });
  await fs.writeFile(
    cacheFile(repo, scope),
    JSON.stringify({
      checked_at: new Date(clock - entry.checkedAgoMs).toISOString(),
      ...(entry.counts ? { counts: entry.counts, fetched_at: new Date(clock - (entry.fetchedAgoMs ?? entry.checkedAgoMs)).toISOString() } : {}),
    })
  );
}

async function readCacheFile(repo = REPO, scope = ACME_SCOPE): Promise<{ checked_at: string; counts?: InboxCounts; fetched_at?: string }> {
  return JSON.parse(await fs.readFile(cacheFile(repo, scope), 'utf8'));
}

async function hookLog(): Promise<string> {
  return fs.readFile(path.join(turnsDir(), 'hook.log'), 'utf8').catch(() => '');
}

async function storeClient(over: Record<string, unknown> = {}): Promise<void> {
  await saveConfig({
    version: 1,
    default_client_id: 'acme',
    clients: {
      acme: { client_id: 'acme', client_name: 'Acme', api_key: 'pub', private_key: 'priv-key', base_url: 'https://coolhand.example', ...over },
    },
  } as never);
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

beforeEach(async () => {
  home = await createTmpHome();
  printed = [];
  spawned = [];
  unref = jest.fn();
  clock = NOW;
  delete process.env.COOLHAND_PRIVATE_KEY;
  delete process.env.COOLHAND_CLIENT_ID;
});

afterEach(async () => {
  await home.cleanup();
});

describe('normalizeRepoRemote', () => {
  test.each([
    ['git@github.com:Acme/api.git', 'github.com/Acme/api'],
    ['https://github.com/acme/api.git', 'github.com/acme/api'],
    ['https://github.com/acme/api/', 'github.com/acme/api'],
    ['ssh://git@GitHub.com:22/acme/api.git', 'github.com/acme/api'],
    ['https://user:p@ss@github.com/acme/api', 'github.com/acme/api'],
    ['github.com/acme/api', 'github.com/acme/api'],
    ['acme/api', 'github.com/acme/api'],
    ['git@gitlab.example.com:group/sub/api.git', 'gitlab.example.com/group/sub/api'],
    ['http://localhost:3000/acme/api', 'localhost/acme/api'],
    ['https://git.corp.example:8443/team/app.git', 'git.corp.example/team/app'],
    ['acme/api.git', 'github.com/acme/api'],
    ['https://github.com/acme/api.github.io', 'github.com/acme/api.github.io'],
  ])('%s', (remote, expected) => {
    expect(normalizeRepoRemote(remote)).toBe(expected);
    // The background process normalizes what the foreground handed it, so it must be stable.
    expect(normalizeRepoRemote(expected)).toBe(expected);
  });

  test.each(['', '   ', 'nope', 'acme.io/api', 'git@github-work:acme/api.git', 'git@gh:o/n', 'a/b/c', 'group/sub/project', 'github.com/owner', 'git@github.com:o/n.git.git', 'https://github.com/acme/api.git.git', '/Users/someone/code/api', 'https://github.com', `acme/${'x'.repeat(300)}`])('rejects %p', (remote) => {
    expect(normalizeRepoRemote(remote)).toBeUndefined();
  });
});

describe('inboxLine', () => {
  test('says nothing when none apply and none are unmatched, whatever else is counted', () => {
    expect(inboxLine(counts({ matching: 0, high_impact: 0, unmapped: 0 }))).toBeUndefined();
    expect(inboxLine(counts({ matching: 0, high_impact: 3, unmapped: 0, stale_assigned: 2 }))).toBeUndefined();
  });

  test('when none apply yet but some are not matched to a repo, points at the triage skill', () => {
    expect(inboxLine(counts({ matching: 0, high_impact: 0, unmapped: 4 }))).toBe(
      "4 Coolhand optimizations aren't matched to a repo yet. Run the coolhand-triage skill to review them."
    );
    expect(inboxLine(counts({ matching: 0, high_impact: 1, unmapped: 1, stale_assigned: 1 }))).toBe(
      "1 Coolhand optimization isn't matched to a repo yet. Run the coolhand-triage skill to review them."
    );
  });

  test('plain count', () => {
    expect(inboxLine(counts({ matching: 3, high_impact: 0 }))).toBe('3 Coolhand optimizations apply to this repo. Run the coolhand-triage skill.');
  });

  test('singular', () => {
    expect(inboxLine(counts({ matching: 1, high_impact: 0 }))).toBe('1 Coolhand optimization applies to this repo. Run the coolhand-triage skill.');
  });

  test('high impact and stale assignments', () => {
    expect(inboxLine(counts({ stale_assigned: 1 }))).toBe(
      '2 Coolhand optimizations apply to this repo (1 high impact, 1 assigned and stale). Run the coolhand-triage skill.'
    );
  });

  test('unmapped ones are appended', () => {
    expect(inboxLine(counts({ unmapped: 3 }))).toBe(
      '2 Coolhand optimizations apply to this repo (1 high impact), 3 not yet matched to a repo. Run the coolhand-triage skill.'
    );
    expect(inboxLine(counts({ high_impact: 0, unmapped: 1 }))).toBe(
      '2 Coolhand optimizations apply to this repo, 1 not yet matched to a repo. Run the coolhand-triage skill.'
    );
  });
});

describe('inbox (the hook side)', () => {
  beforeEach(() => storeClient());

  test('cache hit: prints the cached line at once and starts no refresh', async () => {
    await seedCache({ checkedAgoMs: 60_000, counts: counts() });
    const before = await fs.readFile(cacheFile(), 'utf8');

    expect(await run({ repoAuto: true }, deps())).toBe(0);

    expect(printed).toEqual(['2 Coolhand optimizations apply to this repo (1 high impact). Run the coolhand-triage skill.\n']);
    expect(spawned).toHaveLength(0);
    expect(await fs.readFile(cacheFile(), 'utf8')).toBe(before);
  });

  test('stale cache: still prints, then stamps the entry and refreshes in a detached process', async () => {
    await seedCache({ checkedAgoMs: INBOX_REFRESH_AFTER_MS + 1, counts: counts() });

    expect(await run({ repo: 'https://github.com/acme/api.git', clientId: 'acme' }, deps())).toBe(0);

    expect(printed).toHaveLength(1);
    expect(spawned).toHaveLength(1);
    expect(spawned[0].args.slice(1)).toEqual(['__inbox-refresh', '--repo', REPO, '--client-id', 'acme']);
    expect(spawned[0].opts).toMatchObject({ detached: true, stdio: 'ignore' });
    expect(unref).toHaveBeenCalled();
    // Stamped now (so an overlapping session start does not refresh again) and the last answer kept.
    expect(await readCacheFile()).toEqual({
      checked_at: new Date(NOW).toISOString(),
      counts: counts(),
      fetched_at: new Date(NOW - INBOX_REFRESH_AFTER_MS - 1).toISOString(),
    });
  });

  test('exactly at the refresh age counts as stale, one millisecond before does not', async () => {
    await seedCache({ checkedAgoMs: INBOX_REFRESH_AFTER_MS - 1, counts: counts() });
    await run({ repoAuto: true }, deps());
    expect(spawned).toHaveLength(0);

    await seedCache({ checkedAgoMs: INBOX_REFRESH_AFTER_MS, counts: counts() });
    await run({ repoAuto: true }, deps());
    expect(spawned).toHaveLength(1);
  });

  test('cold run with an empty cache: prints nothing, starts the background fetch, and never calls the network itself', async () => {
    const fetchFn = jest.fn();

    expect(await run({ repoAuto: true }, deps({ fetchFn: fetchFn as never }))).toBe(0);

    expect(printed).toEqual([]);
    expect(spawned).toHaveLength(1);
    // The resolved client is handed on, so the background process fills the entry this process reads.
    expect(spawned[0].args.slice(1)).toEqual(['__inbox-refresh', '--repo', REPO, '--client-id', 'acme']);
    expect(fetchFn).not.toHaveBeenCalled();
    expect((await readCacheFile()).counts).toBeUndefined();
  });

  test('an attempt that has not produced an answer is not retried before the interval is up', async () => {
    await run({ repoAuto: true }, deps());
    clock += 60_000;
    await run({ repoAuto: true }, deps());
    expect(spawned).toHaveLength(1);

    clock += INBOX_REFRESH_AFTER_MS;
    await run({ repoAuto: true }, deps());
    expect(spawned).toHaveLength(2);
  });

  test('a checked_at in the future does not suppress refreshes', async () => {
    await seedCache({ checkedAgoMs: -3_600_000, counts: counts() });
    await run({ repoAuto: true }, deps());
    expect(spawned).toHaveLength(1);
  });

  test('a corrupt cache file is treated as empty', async () => {
    await fs.mkdir(path.dirname(cacheFile()), { recursive: true });
    await fs.writeFile(cacheFile(), '{not json');
    expect(await run({ repoAuto: true }, deps())).toBe(0);
    expect(printed).toEqual([]);
    expect(spawned).toHaveLength(1);
  });

  test('a cache entry with malformed counts shows nothing', async () => {
    await seedCache({ checkedAgoMs: 1, counts: { matching: -1 } as never });
    await run({ repoAuto: true }, deps());
    expect(printed).toEqual([]);
  });

  test('zero matching and zero unmapped optimizations prints nothing', async () => {
    await seedCache({ checkedAgoMs: 1, counts: counts({ matching: 0, high_impact: 0, unmapped: 0 }) });
    await run({ repoAuto: true }, deps());
    expect(printed).toEqual([]);
  });

  test('zero matching but some unmapped prints the unmatched line, and still refreshes a stale cache', async () => {
    await seedCache({ checkedAgoMs: INBOX_REFRESH_AFTER_MS + 1, counts: counts({ matching: 0, high_impact: 0, unmapped: 5 }) });
    await run({ repoAuto: true }, deps());
    expect(printed).toEqual(["5 Coolhand optimizations aren't matched to a repo yet. Run the coolhand-triage skill to review them.\n"]);
    expect(spawned).toHaveLength(1);
  });

  test('the cache is per repository, and SSH and HTTPS clones share it', async () => {
    await seedCache({ checkedAgoMs: 1, counts: counts() });
    await run({ repo: 'https://github.com/acme/api' }, deps());
    expect(printed).toHaveLength(1);

    printed = [];
    await run({ repo: 'git@github.com:acme/web.git' }, deps());
    expect(printed).toEqual([]);
  });

  test('a cached answer older than the show window is not shown, and a refresh is started', async () => {
    await seedCache({ checkedAgoMs: 60_000, fetchedAgoMs: INBOX_SHOW_FOR_MS + 1, counts: counts() });
    await run({ repoAuto: true }, deps());
    expect(printed).toEqual([]);

    await seedCache({ checkedAgoMs: 60_000, fetchedAgoMs: INBOX_SHOW_FOR_MS - 1, counts: counts() });
    await run({ repoAuto: true }, deps());
    expect(printed).toHaveLength(1);
  });

  test('an entry with counts but no fetched_at shows nothing', async () => {
    await fs.mkdir(path.dirname(cacheFile()), { recursive: true });
    await fs.writeFile(cacheFile(), JSON.stringify({ checked_at: new Date(NOW).toISOString(), counts: counts() }));
    await run({ repoAuto: true }, deps());
    expect(printed).toEqual([]);
  });

  test("another client's (or server's) answer is never shown", async () => {
    await seedCache({ checkedAgoMs: 1, counts: counts({ matching: 9 }) }, REPO, 'https://coolhand.example\nother');
    await seedCache({ checkedAgoMs: 1, counts: counts({ matching: 9 }) }, REPO, 'https://staging.example\nacme');
    await run({ repoAuto: true }, deps());
    expect(printed).toEqual([]);
    expect(spawned).toHaveLength(1);
  });

  test('--client-id selects which stored client the answer belongs to', async () => {
    await saveConfig({
      version: 1,
      default_client_id: 'acme',
      clients: {
        acme: { client_id: 'acme', client_name: 'Acme', api_key: 'p1', private_key: 'priv-acme', base_url: 'https://coolhand.example' },
        other: { client_id: 'other', client_name: 'Other', api_key: 'p2', private_key: 'priv-other', base_url: 'https://coolhand.example' },
      },
    } as never);
    await seedCache({ checkedAgoMs: 1, counts: counts({ matching: 5 }) }, REPO, 'https://coolhand.example\nother');
    await run({ repoAuto: true, clientId: 'other' }, deps());
    expect(printed[0]).toMatch(/^5 Coolhand optimizations apply/);
    printed = [];
    await run({ repoAuto: true }, deps());
    expect(printed).toEqual([]);
  });

  describe('--hook-output', () => {
    beforeEach(() => seedCache({ checkedAgoMs: 1, counts: counts({ unmapped: 1 }) }));
    const line = '2 Coolhand optimizations apply to this repo (1 high impact), 1 not yet matched to a repo. Run the coolhand-triage skill.';

    test('plain (the default)', async () => {
      await run({ repoAuto: true, hookOutput: 'plain' }, deps());
      expect(printed).toEqual([`${line}\n`]);
    });

    test('claude: the SessionStart hook JSON that adds the line as context', async () => {
      await run({ repoAuto: true, hookOutput: 'claude' }, deps());
      expect(printed).toHaveLength(1);
      expect(printed[0].endsWith('\n')).toBe(true);
      expect(JSON.parse(printed[0])).toEqual({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: line } });
    });

    test('json: the counts and the line', async () => {
      await run({ repoAuto: true, hookOutput: 'json' }, deps());
      expect(JSON.parse(printed[0])).toEqual({ ...counts({ unmapped: 1 }), message: line });
    });

    test.each(['claude', 'json', 'plain'] as const)('%s prints nothing when there is nothing to say', async (hookOutput) => {
      await seedCache({ checkedAgoMs: 1, counts: counts({ matching: 0, unmapped: 0 }) });
      await run({ repoAuto: true, hookOutput }, deps());
      expect(printed).toEqual([]);
    });

    describe('nothing matches but some are not matched to a repo', () => {
      const unmatched = counts({ matching: 0, high_impact: 0, unmapped: 3 });
      const unmatchedLine = "3 Coolhand optimizations aren't matched to a repo yet. Run the coolhand-triage skill to review them.";
      beforeEach(() => seedCache({ checkedAgoMs: 1, counts: unmatched }));

      test('plain', async () => {
        await run({ repoAuto: true, hookOutput: 'plain' }, deps());
        expect(printed).toEqual([`${unmatchedLine}\n`]);
      });

      test('claude', async () => {
        await run({ repoAuto: true, hookOutput: 'claude' }, deps());
        expect(printed).toHaveLength(1);
        expect(JSON.parse(printed[0])).toEqual({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: unmatchedLine } });
      });

      test('json', async () => {
        await run({ repoAuto: true, hookOutput: 'json' }, deps());
        expect(JSON.parse(printed[0])).toEqual({ ...unmatched, message: unmatchedLine });
      });
    });
  });

  describe('silent failures: exit 0, no output, one log line', () => {
    test('not a git repository (no origin remote)', async () => {
      const gitRemote = async () => {
        throw new Error('fatal: not a git repository');
      };
      expect(await run({ repoAuto: true }, deps({ gitRemote }))).toBe(0);
      expect(printed).toEqual([]);
      expect(spawned).toHaveLength(0);
      expect(await hookLog()).toMatch(/inbox failed: no 'origin' remote here/);
    });

    test('no stored client and no key in the environment: nothing is spawned', async () => {
      await saveConfig({ version: 1, default_client_id: null, clients: {} } as never);
      expect(await run({ repoAuto: true }, deps())).toBe(0);
      expect(printed).toEqual([]);
      expect(spawned).toHaveLength(0);
      expect(await hookLog()).toMatch(/inbox failed: No client selected/);
    });

    test('COOLHAND_CLIENT_ID names a client that is not stored: the default client is not used instead', async () => {
      process.env.COOLHAND_CLIENT_ID = 'nope';
      expect(await run({ repoAuto: true }, deps())).toBe(0);
      expect(spawned).toHaveLength(0);
      expect(await hookLog()).toMatch(/COOLHAND_CLIENT_ID names a client that is not stored/);
    });

    test('the stored client has only a public key', async () => {
      await storeClient({ private_key: undefined });
      expect(await run({ repoAuto: true }, deps())).toBe(0);
      expect(spawned).toHaveLength(0);
      expect(await hookLog()).toMatch(/No private key configured/);
    });

    test('a rejection that is not an Error is still only logged', async () => {
      const gitRemote = (() => Promise.reject(undefined)) as never;
      expect(await run({ repoAuto: true }, deps({ gitRemote }))).toBe(0);
      expect(printed).toEqual([]);
    });

    test('a remote that is not recognizable', async () => {
      expect(await run({ repo: '/Users/someone/code/api' }, deps())).toBe(0);
      expect(printed).toEqual([]);
      expect(spawned).toHaveLength(0);
      expect(await hookLog()).toMatch(/not one this command can match/);
    });

    test('the process cannot be spawned', async () => {
      const spawnFn = (() => {
        throw new Error('EAGAIN');
      }) as unknown as InboxDeps['spawnFn'];
      await seedCache({ checkedAgoMs: INBOX_REFRESH_AFTER_MS * 2, counts: counts() });
      expect(await run({ repoAuto: true }, deps({ spawnFn }))).toBe(0);
      expect(await hookLog()).toMatch(/inbox failed: EAGAIN/);
    });

    test('the cache directory cannot be written', async () => {
      await fs.writeFile(path.join(home.dir, 'cache'), 'a file where the directory should be');
      expect(await run({ repoAuto: true }, deps())).toBe(0);
      expect(printed).toEqual([]);
      expect(spawned).toHaveLength(0);
      expect(await hookLog()).toMatch(/inbox failed/);
    });
  });
});

describe('inbox refresh (the background side)', () => {
  beforeEach(() => storeClient());

  test('fetches the counts with the private key and replaces the cache entry', async () => {
    await seedCache({ checkedAgoMs: INBOX_REFRESH_AFTER_MS * 2, counts: counts({ matching: 9 }) });
    const fetchFn = jest.fn().mockResolvedValue(jsonResponse({ matching: 4, high_impact: 2, unmapped: 1, stale_assigned: 1 }));

    expect(await refresh({ repo: 'git@github.com:acme/api.git' }, deps({ fetchFn }))).toBe(0);

    const [url, init] = fetchFn.mock.calls[0];
    expect(String(url)).toBe('https://coolhand.example/api/v2/optimizations/inbox?repo=github.com%2Facme%2Fapi');
    expect(init.headers).toMatchObject({ 'X-API-Key': 'priv-key' });
    expect(init.redirect).toBe('error');
    expect(await readCacheFile()).toEqual({
      checked_at: new Date(NOW).toISOString(),
      fetched_at: new Date(NOW).toISOString(),
      counts: { matching: 4, high_impact: 2, unmapped: 1, stale_assigned: 1 },
    });
    expect(await hookLog()).toBe('');
  });

  test('sends only the normalized remote, never credentials or the original spelling', async () => {
    const fetchFn = jest.fn().mockResolvedValue(jsonResponse(counts()));
    await refresh({ repo: 'https://user:token@github.com/Acme/api.git' }, deps({ fetchFn }));
    const url = new URL(String(fetchFn.mock.calls[0][0]));
    expect([...url.searchParams.keys()]).toEqual(['repo']);
    expect(url.searchParams.get('repo')).toBe('github.com/Acme/api');
    expect(String(fetchFn.mock.calls[0][0])).not.toMatch(/token/);
  });

  test('uses the selected --client-id', async () => {
    await saveConfig({
      version: 1,
      default_client_id: 'acme',
      clients: {
        acme: { client_id: 'acme', client_name: 'Acme', api_key: 'p1', private_key: 'priv-acme', base_url: 'https://one.example' },
        other: { client_id: 'other', client_name: 'Other', api_key: 'p2', private_key: 'priv-other', base_url: 'https://two.example' },
      },
    } as never);
    const fetchFn = jest.fn().mockResolvedValue(jsonResponse(counts()));
    await refresh({ repo: REPO, clientId: 'other' }, deps({ fetchFn }));
    expect(String(fetchFn.mock.calls[0][0])).toMatch(/^https:\/\/two\.example\//);
    expect(fetchFn.mock.calls[0][1].headers['X-API-Key']).toBe('priv-other');
  });

  test('falls back to COOLHAND_PRIVATE_KEY only when no client is stored', async () => {
    await saveConfig({ version: 1, default_client_id: null, clients: {} } as never);
    process.env.COOLHAND_PRIVATE_KEY = 'env-priv';
    const fetchFn = jest.fn().mockResolvedValue(jsonResponse(counts()));
    await refresh({ repo: REPO }, deps({ fetchFn }));
    expect(String(fetchFn.mock.calls[0][0])).toMatch(/^https:\/\/coolhandlabs\.com\/api\/v2\/optimizations\/inbox/);
    expect(fetchFn.mock.calls[0][1].headers['X-API-Key']).toBe('env-priv');
  });

  test('two COOLHAND_PRIVATE_KEY values never share a cache entry', async () => {
    await saveConfig({ version: 1, default_client_id: null, clients: {} } as never);
    const fetchFn = jest.fn().mockResolvedValue(jsonResponse(counts({ matching: 4 })));
    process.env.COOLHAND_PRIVATE_KEY = 'env-key-one';
    await refresh({ repo: REPO }, deps({ fetchFn }));
    printed = [];
    await run({ repoAuto: true }, deps());
    expect(printed).toHaveLength(1);

    process.env.COOLHAND_PRIVATE_KEY = 'env-key-two';
    printed = [];
    await run({ repoAuto: true }, deps());
    expect(printed).toEqual([]);
    const names = await fs.readdir(path.join(home.dir, 'cache', 'inbox'));
    expect(names.join('')).not.toContain('env-key');
  });

  test('a loopback http server is allowed (local development)', async () => {
    await storeClient({ base_url: 'http://localhost:3000' });
    const fetchFn = jest.fn().mockResolvedValue(jsonResponse(counts()));
    await refresh({ repo: REPO }, deps({ fetchFn }));
    expect(String(fetchFn.mock.calls[0][0])).toMatch(/^http:\/\/localhost:3000\/api\/v2\/optimizations\/inbox/);
  });

  describe('silent failures: exit 0, cache untouched, one log line', () => {
    beforeEach(() => seedCache({ checkedAgoMs: 5000, counts: counts({ matching: 7 }) }));

    async function expectFailure(logPattern: RegExp, fetchFn?: jest.Mock, opts = { repo: REPO }): Promise<void> {
      const before = await fs.readFile(cacheFile(), 'utf8');
      expect(await refresh(opts, deps({ fetchFn: fetchFn as never }))).toBe(0);
      expect(await fs.readFile(cacheFile(), 'utf8')).toBe(before);
      expect(printed).toEqual([]);
      expect(await hookLog()).toMatch(logPattern);
    }

    test('no stored client and no key in the environment', async () => {
      await saveConfig({ version: 1, default_client_id: null, clients: {} } as never);
      const fetchFn = jest.fn();
      await expectFailure(/inbox refresh failed: No client selected/, fetchFn);
      expect(fetchFn).not.toHaveBeenCalled();
    });

    test('several clients and none is the default', async () => {
      await saveConfig({
        version: 1,
        default_client_id: null,
        clients: {
          a: { client_id: 'a', client_name: 'A', api_key: 'x', private_key: 'pa', base_url: 'https://a.example' },
          b: { client_id: 'b', client_name: 'B', api_key: 'y', private_key: 'pb', base_url: 'https://b.example' },
        },
      } as never);
      await expectFailure(/No client selected/, jest.fn());
    });

    test('an unknown --client-id', async () => {
      await expectFailure(/No client "nope" is configured/, jest.fn(), { repo: REPO, clientId: 'nope' } as never);
    });

    test('the client has only a public key', async () => {
      await storeClient({ private_key: undefined });
      const fetchFn = jest.fn();
      await expectFailure(/No private key configured/, fetchFn);
      expect(fetchFn).not.toHaveBeenCalled();
    });

    test('the stored base_url would send the key over plain http', async () => {
      await storeClient({ base_url: 'http://coolhand.example' });
      const fetchFn = jest.fn();
      await expectFailure(/Refusing to send the API key/, fetchFn);
      expect(fetchFn).not.toHaveBeenCalled();
    });

    test('offline', async () => {
      await expectFailure(/fetch failed/, jest.fn().mockRejectedValue(new TypeError('fetch failed')));
    });

    test('a server error', async () => {
      await expectFailure(/server answered HTTP 500/, jest.fn().mockResolvedValue(jsonResponse({}, 500)));
    });

    test('a rejected key', async () => {
      await expectFailure(/the private key was rejected \(HTTP 401\)/, jest.fn().mockResolvedValue(jsonResponse({ error: 'x' }, 401)));
    });

    test('an endpoint that is not deployed yet', async () => {
      await expectFailure(/server answered HTTP 404/, jest.fn().mockResolvedValue(jsonResponse({}, 404)));
    });

    test('a body that is not the four counts', async () => {
      await expectFailure(/not the four counts/, jest.fn().mockResolvedValue(jsonResponse({ matching: 'many' })));
      await expectFailure(/not the four counts/, jest.fn().mockResolvedValue(jsonResponse({ matching: 1, high_impact: 0, unmapped: 0 })));
    });

    test('a body that is not JSON', async () => {
      await expectFailure(/inbox refresh failed/, jest.fn().mockResolvedValue(new Response('<html>', { status: 200 })));
    });

    test('a request that never finishes is cut off by the timeout signal', async () => {
      const timeout = jest.spyOn(AbortSignal, 'timeout');
      try {
        const fetchFn = jest.fn().mockImplementation((_url, init: { signal: AbortSignal }) => {
          expect(init.signal).toBeInstanceOf(AbortSignal);
          return Promise.reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
        });
        await expectFailure(/aborted due to timeout/, fetchFn);
        expect(timeout).toHaveBeenCalledWith(INBOX_REQUEST_TIMEOUT_MS);
        expect(INBOX_REQUEST_TIMEOUT_MS).toBeLessThan(10_000); // well under the hook's own limit
      } finally {
        timeout.mockRestore();
      }
    });

    test('an unusable --repo', async () => {
      await expectFailure(/--repo is required/, jest.fn(), { repo: 'nope' });
    });

    test('a key in an error message is not written to the log', async () => {
      const key = 'a'.repeat(64);
      await storeClient({ private_key: key });
      await expectFailure(/inbox refresh failed: boom REDACTED/, jest.fn().mockRejectedValue(new Error(`boom ${key}`)));
      expect(await hookLog()).not.toContain(key);
    });
  });

  test('a failed refresh leaves the last good counts showing', async () => {
    await seedCache({ checkedAgoMs: INBOX_REFRESH_AFTER_MS * 2, counts: counts({ matching: 7 }) });
    await refresh({ repo: REPO }, deps({ fetchFn: jest.fn().mockRejectedValue(new Error('offline')) as never }));
    await run({ repoAuto: true }, deps());
    expect(printed[0]).toMatch(/^7 Coolhand optimizations apply/);
  });
});

describe('the whole cycle, on a fake clock', () => {
  test('cold run, background fill, hits, then a stale refresh with new numbers', async () => {
    await storeClient();
    const answers = [counts({ matching: 2 }), counts({ matching: 3, high_impact: 0 })];
    const fetchFn = jest.fn().mockImplementation(async () => jsonResponse(answers.shift()));

    await run({ repoAuto: true }, deps());
    expect(printed).toEqual([]);
    expect(spawned).toHaveLength(1);

    await refresh({ repo: spawned[0].args[3] }, deps({ fetchFn }));
    clock += 60_000;
    await run({ repoAuto: true }, deps());
    expect(printed).toEqual(['2 Coolhand optimizations apply to this repo (1 high impact). Run the coolhand-triage skill.\n']);
    expect(spawned).toHaveLength(1);

    clock += INBOX_REFRESH_AFTER_MS;
    printed = [];
    await run({ repoAuto: true }, deps());
    expect(printed).toHaveLength(1); // the old answer, immediately
    expect(spawned).toHaveLength(2);
    await refresh({ repo: spawned[1].args[3] }, deps({ fetchFn }));

    printed = [];
    await run({ repoAuto: true }, deps());
    expect(printed).toEqual(['3 Coolhand optimizations apply to this repo. Run the coolhand-triage skill.\n']);
  });
});

describe('arguments', () => {
  test('parses every flag in both spellings', () => {
    expect(parseInboxArgs(['--repo', 'a/b', '--hook-output', 'claude', '--client-id', 'x'])).toEqual({ repo: 'a/b', hookOutput: 'claude', clientId: 'x' });
    expect(parseInboxArgs(['--repo=a/b', '--hook-output=json', '--client-id=x'])).toEqual({ repo: 'a/b', hookOutput: 'json', clientId: 'x' });
    expect(parseInboxArgs(['--repo-auto'])).toEqual({ repoAuto: true });
    expect(parseInboxArgs([])).toEqual({});
  });

  test.each([
    [['--repo', 'a/b', '--repo-auto'], /cannot be combined/],
    [['--hook-output', 'xml'], /must be one of claude, plain, json/],
    [['--repo'], /--repo requires a value/],
    [['--repo-auto=yes'], /--repo-auto takes no value/],
    [['--bogus'], /does not take --bogus/],
    [['positional'], /does not take positional/],
  ])('rejects %j', (argv, message) => {
    expect(() => parseInboxArgs(argv)).toThrow(message);
  });

  describe('bad flags', () => {
    let original: PropertyDescriptor | undefined;
    const setTTY = (value: boolean) => Object.defineProperty(process.stdin, 'isTTY', { value, configurable: true });
    beforeEach(() => {
      original = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
    });
    afterEach(() => {
      if (original) {
        Object.defineProperty(process.stdin, 'isTTY', original);
      } else {
        delete (process.stdin as { isTTY?: boolean }).isTTY;
      }
    });

    test('in a hook (no terminal): exits 0, prints nothing and logs', async () => {
      setTTY(false);
      const stdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
      const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
      try {
        expect(await runInboxCommand(['--hook-output', 'xml'])).toBe(0);
        expect(stdout).not.toHaveBeenCalled();
        expect(info).not.toHaveBeenCalled();
      } finally {
        stdout.mockRestore();
        info.mockRestore();
      }
      expect(await hookLog()).toMatch(/inbox: --hook-output must be one of/);
    });

    test('by a person at a terminal: reported, exit 1, not logged', async () => {
      setTTY(true);
      const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
      try {
        expect(await runInboxCommand(['--hook-output', 'xml'])).toBe(1);
        expect(info).toHaveBeenCalledWith(expect.stringMatching(/--hook-output must be one of claude, plain, json \[INVALID_ARGS\]/));
      } finally {
        info.mockRestore();
      }
      expect(await hookLog()).toBe('');
    });
  });
});

describe('the session-start fast path', () => {
  const SRC = path.join(__dirname, '..', '..', 'src');

  /** Every file reachable from `file` through value imports (`import type` costs nothing at run time), and every bare package they import. */
  function reachable(file: string, seen = new Set<string>(), packages = new Set<string>()): { files: Set<string>; packages: Set<string> } {
    if (seen.has(file)) {
      return { files: seen, packages };
    }
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s+'([^']+)'/gm)) {
      const spec = match[1];
      if (spec.startsWith('.')) {
        reachable(path.resolve(path.dirname(file), spec.replace(/\.js$/, '.ts')), seen, packages);
      } else if (!spec.startsWith('node:')) {
        packages.add(spec);
      }
    }
    return { files: seen, packages };
  }

  test('inbox.ts imports no API client, no coolhand-node and not the CLI itself (it runs on every session start)', () => {
    const { files, packages } = reachable(path.join(SRC, 'commands', 'inbox.ts'));
    const relative = [...files].map((f) => path.relative(SRC, f));
    expect(relative).not.toContain('cli.ts');
    expect(relative.filter((f) => f.startsWith('api'))).toEqual([]);
    expect(relative).not.toContain(path.join('commands', 'mcp-call.ts'));
    expect([...packages].filter((p) => !['fs', 'os', 'path', 'crypto', 'child_process', 'readline'].includes(p))).toEqual([]);
  });
});
