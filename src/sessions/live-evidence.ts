import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readTail } from '../hooks/adapters/shared.js';
import { cleanText, sanitizeInput } from './blocks.js';
import { redactSecrets } from './redact-secrets.js';
import { defaultProjectsDir, parseExchanges, type Exchange } from './claude-scanner.js';
import { defaultCoworkSessionsDir } from './cowork-scanner.js';
import { parseCopilotExchanges } from './copilot-scanner.js';
import { parseCursorExchanges } from './cursor-scanner.js';

/**
 * Evidence for a `coolhand wildcard` report, taken from the agent's own session transcript so the
 * agent need not copy its reasoning into the call. It is the last few turns before the call,
 * redacted and capped. The agent's thinking blocks are NOT included: they are the most sensitive
 * content in a transcript, and the turns' text and tool calls already show what was tried.
 *
 * Everything here is best effort and never throws: a missing or unreadable transcript yields no
 * evidence, and the report is filed without it.
 */

export type LiveAgent = 'claude' | 'cowork' | 'copilot' | 'cursor';

export interface LiveTranscript {
  agent: LiveAgent;
  path: string;
}

export interface LocateOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** Current time in ms; only for tests. */
  now?: number;
  /** A transcript last written longer ago than this is not a live session. */
  maxAgeMs?: number;
  claudeDir?: string;
  cursorDir?: string;
  coworkDir?: string;
  copilotDir?: string;
}

/** The newest transcript counts as the live one only if it was written this recently. */
export const LIVE_WINDOW_MS = 10 * 60 * 1000;

/** How many of the latest exchanges become evidence, and the total size they may take. */
export const EVIDENCE_EXCHANGES = 6;
export const EVIDENCE_MAX_CHARS = 8000;

/** Only the last few exchanges are used, so only the end of the transcript is read. */
const EVIDENCE_TAIL_BYTES = 1024 * 1024;
const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const USER_CHARS = 1500;
const ASSISTANT_CHARS = 2000;
const TOOL_CHARS = 300;
/** Extra characters redacted before a long text is cut, so a cut never lands inside a secret. */
const REDACT_MARGIN_CHARS = 20_000;

export function defaultCopilotSessionsDir(): string {
  return path.join(os.homedir(), '.copilot', 'session-state');
}

async function mtimeOf(file: string): Promise<number | undefined> {
  try {
    // lstat, so a symlink is never followed: only a regular file counts as a transcript.
    const stat = await fs.lstat(file);
    return stat.isFile() ? stat.mtimeMs : undefined;
  } catch {
    return undefined;
  }
}

async function listDir(dir: string): Promise<string[]> {
  try {
    return await fs.readdir(dir);
  } catch {
    return [];
  }
}

/** Claude Code names a project's folder after its working directory, every non-alphanumeric character as `-`. */
function claudeProjectFolder(cwd: string): string {
  return cwd.replace(/[^A-Za-z0-9]/g, '-');
}

/** Newest file among `candidates` that was written within the live window. */
async function newest(candidates: Array<{ agent: LiveAgent; path: string }>, now: number, maxAgeMs: number): Promise<LiveTranscript | undefined> {
  let best: (LiveTranscript & { mtime: number }) | undefined;
  const mtimes = await Promise.all(candidates.map((candidate) => mtimeOf(candidate.path)));
  for (const [i, candidate] of candidates.entries()) {
    const mtime = mtimes[i];
    if (mtime === undefined || now - mtime > maxAgeMs) {
      continue;
    }
    if (!best || mtime > best.mtime) {
      best = { ...candidate, mtime };
    }
  }
  return best ? { agent: best.agent, path: best.path } : undefined;
}

/**
 * Find the transcript of the session this process is running inside. An exact answer wins: Claude
 * Code's session id in the environment (`CLAUDE_CODE_SESSION_ID`), or Cursor's transcript path
 * (`CURSOR_TRANSCRIPT_PATH`). Otherwise the most recently written transcript of the current
 * directory's Claude Code project is used, and failing that the newest Copilot or Cowork one; in
 * either case only if it changed within the last few minutes. Never throws.
 */
export async function findLiveTranscript(options: LocateOptions = {}): Promise<LiveTranscript | undefined> {
  try {
    const env = options.env ?? process.env;
    const cwd = options.cwd ?? process.cwd();
    const now = options.now ?? Date.now();
    const maxAgeMs = options.maxAgeMs ?? LIVE_WINDOW_MS;
    const claudeDir = options.claudeDir ?? defaultProjectsDir();
    const coworkDir = options.coworkDir ?? defaultCoworkSessionsDir();
    const copilotDir = options.copilotDir ?? defaultCopilotSessionsDir();

    const sessionId = env.CLAUDE_CODE_SESSION_ID?.trim();
    if (sessionId && SAFE_ID.test(sessionId)) {
      const files = (await listDir(claudeDir)).map((project) => path.join(claudeDir, project, `${sessionId}.jsonl`));
      const found = (await Promise.all(files.map((file) => mtimeOf(file)))).findIndex((mtime) => mtime !== undefined);
      if (found >= 0) {
        return { agent: 'claude', path: files[found] };
      }
      // Claude Code told us exactly which session this is and it isn't on disk where expected: guessing
      // could upload some other session's conversation, so no evidence is the safe answer.
      return undefined;
    }

    const cursorPath = env.CURSOR_TRANSCRIPT_PATH?.trim();
    if (cursorPath) {
      // Whatever this file holds is uploaded, so it must look like a transcript: an absolute path to a
      // regular `.jsonl` file under ~/.cursor. Real paths are compared, so a symlinked directory can't lead
      // out of it, and mtimeOf refuses a symlinked file.
      if (!path.isAbsolute(cursorPath) || !/\.jsonl$/i.test(cursorPath)) {
        return undefined;
      }
      try {
        const root = path.join(await fs.realpath(options.cursorDir ?? path.join(os.homedir(), '.cursor')), path.sep);
        const real = path.join(await fs.realpath(path.dirname(cursorPath)), path.basename(cursorPath));
        return real.startsWith(root) && (await mtimeOf(real)) !== undefined ? { agent: 'cursor', path: real } : undefined;
      } catch {
        return undefined;
      }
    }

    // A Claude Code transcript of this directory's project is the best guess and wins over the agents whose
    // transcripts can't be tied to a directory (Copilot, Cowork): those are only tried when it finds nothing.
    const projectDir = path.join(claudeDir, claudeProjectFolder(cwd));
    const claude = (await listDir(projectDir)).filter((name) => name.endsWith('.jsonl')).map((name) => ({ agent: 'claude' as const, path: path.join(projectDir, name) }));
    const fromClaude = await newest(claude, now, maxAgeMs);
    if (fromClaude) {
      return fromClaude;
    }

    const copilot = (await listDir(copilotDir)).map((id) => ({ agent: 'copilot' as const, path: path.join(copilotDir, id, 'events.jsonl') }));
    // Cowork keeps <workspace>/<session>/local_<id>/audit.jsonl: walked to exactly that depth, not recursively.
    const cowork: Array<{ agent: LiveAgent; path: string }> = [];
    await Promise.all(
      (await listDir(coworkDir)).map(async (workspace) => {
        await Promise.all(
          (await listDir(path.join(coworkDir, workspace))).map(async (session) => {
            for (const run of await listDir(path.join(coworkDir, workspace, session))) {
              if (run.startsWith('local_')) {
                cowork.push({ agent: 'cowork', path: path.join(coworkDir, workspace, session, run, 'audit.jsonl') });
              }
            }
          })
        );
      })
    );
    return await newest([...copilot, ...cowork], now, maxAgeMs);
  } catch {
    return undefined;
  }
}

async function exchangesOf(transcript: LiveTranscript): Promise<Exchange[]> {
  // Copilot rewrites a snapshot of the whole conversation on every model call, so its file can be huge: like the
  // others, only the tail is read (a cut first line is skipped by the parsers).
  const text = (await readTail(transcript.path, EVIDENCE_TAIL_BYTES)).toString('utf8');
  const parsed = transcript.agent === 'copilot' ? parseCopilotExchanges(text) : transcript.agent === 'cursor' ? parseCursorExchanges(text) : parseExchanges(text);
  return parsed.exchanges;
}

function blockText(block: unknown): string | undefined {
  if (!block || typeof block !== 'object') {
    return undefined;
  }
  const b = block as { type?: unknown; text?: unknown; name?: unknown; input?: unknown; is_error?: unknown; content?: unknown };
  if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) {
    return b.text.trim();
  }
  if (b.type === 'tool_use') {
    let input = '';
    try {
      // sanitizeInput redacts by field name too (`{"password": ...}`, `--token X`), which scanning text can't.
      input = b.input === undefined ? '' : ` ${JSON.stringify(sanitizeInput(b.input))}`;
    } catch {
      // An input that can't be serialised is shown by name only.
    }
    return cleanText(`[tool call: ${typeof b.name === 'string' ? b.name : 'unknown'}]${input}`, TOOL_CHARS);
  }
  // A failed call is what a blocker is usually about; successful output is not worth the room.
  if (b.type === 'tool_result' && b.is_error === true) {
    const content = typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? '');
    return cleanText(`[tool error] ${content}`, TOOL_CHARS);
  }
  return undefined;
}

/**
 * The last `max` characters of `text`, redacted. A long text is cut from its start (the end is the part
 * nearest the blocker), but never before redaction: a cut can land inside a secret and leave a fragment no
 * pattern recognises. So a window `REDACT_MARGIN_CHARS` wider than the result is redacted first, and only
 * its last `max` characters are kept: whatever the window's cut start left behind is far from the kept end.
 * The window's first, possibly cut, word is dropped as well.
 */
function tailOf(text: string, max: number): string {
  if (text.length <= max + REDACT_MARGIN_CHARS) {
    const cleaned = redactSecrets(text).trim();
    return cleaned.length > max ? `…${cleaned.slice(-max)}` : cleaned;
  }
  const window = text.slice(-(max + REDACT_MARGIN_CHARS));
  const firstBreak = window.search(/\s/);
  const whole = firstBreak < 0 ? window : window.slice(firstBreak);
  return `…${redactSecrets(whole).trim().slice(-max)}`;
}

function renderExchange(exchange: Exchange): string {
  const lines: string[] = [];
  if (exchange.userText?.trim()) {
    lines.push(`User: ${cleanText(exchange.userText, USER_CHARS)}`);
  }
  const assistant: string[] = [];
  for (const message of exchange.messages ?? []) {
    for (const block of message.blocks) {
      const text = blockText(block);
      if (text) {
        assistant.push(text);
      }
    }
  }
  const body = assistant.join('\n') || exchange.assistantText?.trim() || '';
  if (body) {
    lines.push(`Assistant: ${tailOf(body, ASSISTANT_CHARS)}`);
  }
  return lines.join('\n');
}

/**
 * The last `count` exchanges as plain text, newest last, within `maxChars` (the newest exchanges win
 * when the room runs out). Every string is redacted before it is capped. Returns undefined when
 * there is nothing to show.
 */
export function formatEvidence(exchanges: Exchange[], count = EVIDENCE_EXCHANGES, maxChars = EVIDENCE_MAX_CHARS): string | undefined {
  const rendered = exchanges.slice(-count).map(renderExchange).filter(Boolean);
  const kept: string[] = [];
  let used = 0;
  for (let i = rendered.length - 1; i >= 0; i--) {
    const piece = rendered[i];
    const room = maxChars - used - (kept.length > 0 ? 2 : 0);
    if (room <= 0) {
      break;
    }
    if (piece.length > room) {
      // Only the newest exchange may be cut, and from its start, so its end survives.
      if (kept.length === 0) {
        kept.unshift(`…${piece.slice(-(room - 1))}`);
      }
      break;
    }
    kept.unshift(piece);
    used += piece.length + (kept.length > 1 ? 2 : 0);
  }
  return kept.length > 0 ? kept.join('\n\n') : undefined;
}

/**
 * Evidence for a wildcard report: the live session's last few turns, or undefined when no live
 * transcript is found or it holds nothing useful. Never throws.
 */
export async function collectEvidence(options: LocateOptions = {}): Promise<string | undefined> {
  try {
    const transcript = await findLiveTranscript(options);
    if (!transcript) {
      return undefined;
    }
    return formatEvidence(await exchangesOf(transcript));
  } catch {
    return undefined;
  }
}
