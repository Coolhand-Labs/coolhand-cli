import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { collectEvidence, findLiveTranscript, formatEvidence } from '../../src/sessions/live-evidence.js';
import { parseExchanges } from '../../src/sessions/claude-scanner.js';
import { events } from '../helpers/copilot-transcript.js';

const user = (text: string) => JSON.stringify({ type: 'user', message: { role: 'user', content: text }, timestamp: '2026-01-01T00:00:00Z' });
const assistant = (id: string, blocks: unknown[]) =>
  JSON.stringify({ type: 'assistant', requestId: id, message: { role: 'assistant', id, model: 'claude-test', content: blocks } });
const text = (t: string) => ({ type: 'text', text: t });

describe('live evidence', () => {
  let tmp: string;
  let claudeDir: string;
  let coworkDir: string;
  let copilotDir: string;
  const cwd = '/work/my.project';
  const folder = '-work-my-project';

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'live-evidence-'));
    claudeDir = path.join(tmp, 'claude');
    coworkDir = path.join(tmp, 'cowork');
    copilotDir = path.join(tmp, 'copilot');
    await fs.mkdir(path.join(claudeDir, folder), { recursive: true });
  });

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  const dirs = () => ({ claudeDir, coworkDir, copilotDir });
  const write = async (file: string, lines: string[], ageMs = 0): Promise<string> => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, lines.join('\n') + '\n');
    const when = new Date(Date.now() - ageMs);
    await fs.utimes(file, when, when);
    return file;
  };

  describe('findLiveTranscript', () => {
    test('uses the session id in the environment, whatever else is newer', async () => {
      const exact = await write(path.join(claudeDir, 'other-project', 'abc-123.jsonl'), [user('hi')], 60 * 60 * 1000);
      await write(path.join(claudeDir, folder, 'newer.jsonl'), [user('newer')]);
      const found = await findLiveTranscript({ cwd, env: { CLAUDE_CODE_SESSION_ID: 'abc-123' }, ...dirs() });
      expect(found).toEqual({ agent: 'claude', path: exact });
    });

    test('ignores a session id that is not a plain id', async () => {
      await write(path.join(tmp, 'escape.jsonl'), [user('x')]);
      const found = await findLiveTranscript({ cwd, env: { CLAUDE_CODE_SESSION_ID: '../../escape' }, ...dirs() });
      expect(found).toBeUndefined();
    });

    test('uses Cursor\'s transcript path from the environment', async () => {
      const file = await write(path.join(tmp, 'cursor.jsonl'), [JSON.stringify({ role: 'user', content: 'hi' })]);
      expect(await findLiveTranscript({ cwd, env: { CURSOR_TRANSCRIPT_PATH: file }, ...dirs() })).toEqual({ agent: 'cursor', path: file });
    });

    test('without an id, takes the newest recent transcript of the current directory\'s project', async () => {
      await write(path.join(claudeDir, folder, 'old.jsonl'), [user('old')], 60_000);
      const newest = await write(path.join(claudeDir, folder, 'new.jsonl'), [user('new')], 1_000);
      await write(path.join(claudeDir, '-elsewhere', 'other.jsonl'), [user('elsewhere')]);
      expect(await findLiveTranscript({ cwd, env: {}, ...dirs() })).toEqual({ agent: 'claude', path: newest });
    });

    test('never uses a stale transcript', async () => {
      await write(path.join(claudeDir, folder, 'stale.jsonl'), [user('old')], 30 * 60 * 1000);
      expect(await findLiveTranscript({ cwd, env: {}, ...dirs() })).toBeUndefined();
    });

    test('finds a recent Copilot session and a recent Cowork session', async () => {
      const copilot = await write(path.join(copilotDir, 'sess-1', 'events.jsonl'), [events.user('hi')], 5_000);
      expect(await findLiveTranscript({ cwd, env: {}, ...dirs() })).toEqual({ agent: 'copilot', path: copilot });

      const cowork = await write(path.join(coworkDir, 'ws', 'cs', 'local_u1', 'audit.jsonl'), [user('hi')], 1_000);
      expect(await findLiveTranscript({ cwd, env: {}, ...dirs() })).toEqual({ agent: 'cowork', path: cowork });
    });

    test('finds nothing, and does not throw, when no agent has any sessions', async () => {
      expect(await findLiveTranscript({ cwd, env: {}, ...dirs() })).toBeUndefined();
    });
  });

  describe('formatEvidence', () => {
    const exchangesOf = (lines: string[]) => parseExchanges(lines.join('\n')).exchanges;

    test('renders the prompts, replies, tool calls and tool errors, oldest first', () => {
      const out = formatEvidence(
        exchangesOf([
          user('run the migration'),
          assistant('m1', [text('Connecting to the database.'), { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'psql -h localhost' } }]),
          JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'connection refused' }] } }),
          assistant('m2', [text('No database is reachable.')]),
        ])
      );
      expect(out).toContain('User: run the migration');
      expect(out).toContain('Connecting to the database.');
      expect(out).toContain('[tool call: Bash]');
      expect(out).toContain('[tool error] connection refused');
      expect(out).toContain('No database is reachable.');
      expect(out!.indexOf('User:')).toBeLessThan(out!.indexOf('No database'));
    });

    test('leaves out thinking blocks and successful tool output', () => {
      const out = formatEvidence(
        exchangesOf([
          user('go'),
          assistant('m1', [{ type: 'thinking', thinking: 'SECRET REASONING' }, text('done'), { type: 'tool_use', id: 't1', name: 'Read', input: {} }]),
          JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'LONG FILE BODY' }] } }),
        ])
      );
      expect(out).not.toContain('SECRET REASONING');
      expect(out).not.toContain('LONG FILE BODY');
    });

    test('redacts secrets before capping', () => {
      const out = formatEvidence(exchangesOf([user('my key is sk-abcdefghijklmnopqrstuvwxyz0123456789'), assistant('m1', [text('ok')])]));
      expect(out).not.toContain('sk-abcdefghijklmnopqrstuvwxyz');
      expect(out).toContain('[REDACTED]');
    });

    test('keeps only the last few exchanges, within the size cap, newest first to survive', () => {
      const lines: string[] = [];
      for (let i = 0; i < 20; i++) {
        lines.push(user(`prompt ${i}`), assistant(`m${i}`, [text(`reply ${i} ${'x'.repeat(2500)}`)]));
      }
      const out = formatEvidence(exchangesOf(lines))!;
      expect(out.length).toBeLessThanOrEqual(8000);
      expect(out).toContain('prompt 19');
      expect(out).not.toContain('prompt 3');
    });

    test('cuts a single oversized turn from its start so its end survives', () => {
      const out = formatEvidence(exchangesOf([user('go'), assistant('m1', [text('a'.repeat(5000) + 'THE END')])]), 6, 500)!;
      expect(out.length).toBeLessThanOrEqual(500);
      expect(out.endsWith('THE END')).toBe(true);
    });

    test('is undefined when there is nothing to show', () => {
      expect(formatEvidence([])).toBeUndefined();
    });
  });

  describe('collectEvidence', () => {
    test('reads a Claude Code transcript end to end', async () => {
      await write(path.join(claudeDir, folder, 's.jsonl'), [user('deploy it'), assistant('m1', [text('There is no network access.')])]);
      const out = await collectEvidence({ cwd, env: {}, ...dirs() });
      expect(out).toContain('User: deploy it');
      expect(out).toContain('There is no network access.');
    });

    test('reads a Copilot transcript end to end', async () => {
      await write(path.join(copilotDir, 's1', 'events.jsonl'), [events.user('deploy it'), events.assistant('No network.')]);
      const out = await collectEvidence({ cwd, env: {}, ...dirs() });
      expect(out).toContain('User: deploy it');
      expect(out).toContain('No network.');
    });

    test('reads a Cursor transcript end to end', async () => {
      const file = await write(path.join(tmp, 'c.jsonl'), [
        JSON.stringify({ role: 'user', message: { content: [{ type: 'text', text: '<user_query>\nship it\n</user_query>' }] } }),
        JSON.stringify({ role: 'assistant', message: { content: [{ type: 'text', text: 'Cannot reach the registry.' }] } }),
      ]);
      const out = await collectEvidence({ cwd, env: { CURSOR_TRANSCRIPT_PATH: file }, ...dirs() });
      expect(out).toContain('User: ship it');
      expect(out).toContain('Cannot reach the registry.');
    });

    test('is undefined when there is no live transcript', async () => {
      expect(await collectEvidence({ cwd, env: {}, ...dirs() })).toBeUndefined();
    });
  });
});
