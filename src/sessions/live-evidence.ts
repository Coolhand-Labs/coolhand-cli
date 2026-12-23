import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readEvents } from '../hooks/adapters/copilot.js';
import { readTail, TRANSCRIPT_TAIL_BYTES } from '../hooks/adapters/shared.js';
import { cleanText } from './blocks.js';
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
  coworkDir?: string;
  copilotDir?: string;
}

/** The newest transcript counts as the live one only if it was written this recently. */
export const LIVE_WINDOW_MS = 10 * 60 * 1000;

/** How many of the latest exchanges become evidence, and the total size they may take. */
export const EVIDENCE_EXCHANGES = 6;
export const EVIDENCE_MAX_CHARS = 8000;

const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const USER_CHARS = 1500;
const ASSISTANT_CHARS = 2000;
const TOOL_CHARS = 300;

export function defaultCopilotSessionsDir(): string {
  return path.join(os.homedir(), '.copilot', 'session-state');
}

async function mtimeOf(file: string): Promise<number | undefined> {
  try {
    const stat = await fs.stat(file);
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
  for (const candidate of candidates) {
    const mtime = await mtimeOf(candidate.path);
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
 * (`CURSOR_TRANSCRIPT_PATH`). Otherwise the most recently written transcript of any supported agent
 * is used, but only if it changed within the last few minutes; Claude Code's are limited to the
 * current directory's project. Never throws.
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
      for (const project of await listDir(claudeDir)) {
        const file = path.join(claudeDir, project, `${sessionId}.jsonl`);
        if ((await mtimeOf(file)) !== undefined) {
          return { agent: 'claude', path: file };
        }
      }
    }

    const cursorPath = env.CURSOR_TRANSCRIPT_PATH?.trim();
    if (cursorPath && path.isAbsolute(cursorPath) && (await mtimeOf(cursorPath)) !== undefined) {
      return { agent: 'cursor', path: cursorPath };
    }

    const candidates: Array<{ agent: LiveAgent; path: string }> = [];
    const projectDir = path.join(claudeDir, claudeProjectFolder(cwd));
    for (const name of await listDir(projectDir)) {
      if (name.endsWith('.jsonl')) {
        candidates.push({ agent: 'claude', path: path.join(projectDir, name) });
      }
    }
    for (const id of await listDir(copilotDir)) {
      candidates.push({ agent: 'copilot', path: path.join(copilotDir, id, 'events.jsonl') });
    }
    // Cowork keeps <workspace>/<session>/local_<id>/audit.jsonl; the folder is only walked when it exists.
    try {
      const names = await fs.readdir(coworkDir, { recursive: true });
      for (const name of names) {
        if (/(^|[/\\])local_[^/\\]+[/\\]audit\.jsonl$/.test(name)) {
          candidates.push({ agent: 'cowork', path: path.join(coworkDir, name) });
        }
      }
    } catch {
      // No Cowork sessions on this machine.
    }
    return await newest(candidates, now, maxAgeMs);
  } catch {
    return undefined;
  }
}

async function exchangesOf(transcript: LiveTranscript): Promise<Exchange[]> {
  if (transcript.agent === 'copilot') {
    return parseCopilotExchanges(await readEvents(transcript.path)).exchanges;
  }
  const text = (await readTail(transcript.path, TRANSCRIPT_TAIL_BYTES)).toString('utf8');
  return (transcript.agent === 'cursor' ? parseCursorExchanges(text) : parseExchanges(text)).exchanges;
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
      input = b.input === undefined ? '' : ` ${JSON.stringify(b.input)}`;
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
    // Keep the end of a long turn: that is the part nearest the blocker.
    const cleaned = cleanText(body);
    lines.push(`Assistant: ${cleaned.length > ASSISTANT_CHARS ? `…${cleaned.slice(-ASSISTANT_CHARS)}` : cleaned}`);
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
