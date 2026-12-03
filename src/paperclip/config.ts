import { promises as fs } from 'fs';
import * as path from 'path';
import { atomicWriteFile, configDir } from '../config.js';
import { CliError } from '../errors.js';

/**
 * What `coolhand paperclip install` saves for `paperclip heartbeat`: ids and settings only, never a
 * credential. It lives beside config.json (not in it) so `coolhand logout` does not wipe it.
 */
export interface PaperclipConfig {
  version: 1;
  paperclip_url: string;
  company_id: string;
  project_id: string;
  lead_agent_id: string;
  agent_id: string;
  routine_id: string;
  /** Key of the Paperclip secret holding the Coolhand private key. */
  secret_key: string;
  /** Coolhand server the stored private key belongs to. */
  coolhand_base_url: string;
  /** Most optimizations the heartbeat opens implementation sub-issues for per day. */
  daily_cap: number;
  /** How often the heartbeat opens a new parent issue; weekly is the only supported value. */
  parent_issue_cadence: 'weekly';
  /** CLI version whose absolute path was recorded as the agent command. */
  cli_version: string;
  paperclip_version: string;
  installed_at: string;
}

export function paperclipConfigPath(): string {
  return path.join(configDir(), 'paperclip.json');
}

export async function loadPaperclipConfig(): Promise<PaperclipConfig | null> {
  const filePath = paperclipConfigPath();
  let raw: string;
  try {
    raw = await fs.readFile(filePath, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw new CliError('CONFIG_READ_FAILED', `Failed to read ${filePath}: ${(err as Error).message}`);
  }
  const corrupt = (why: string): CliError =>
    new CliError('CONFIG_READ_FAILED', `Paperclip config at ${filePath} is not usable (${why}). Delete the file and run the command again.`);
  let parsed: Partial<PaperclipConfig>;
  try {
    parsed = JSON.parse(raw) as Partial<PaperclipConfig>;
  } catch (err) {
    throw corrupt(`not valid JSON: ${(err as Error).message}`);
  }
  const required = ['paperclip_url', 'company_id', 'project_id', 'lead_agent_id', 'agent_id', 'routine_id'] as const;
  const missing = required.find((k) => typeof parsed?.[k] !== 'string');
  if (parsed?.version !== 1 || missing) {
    throw corrupt(parsed?.version !== 1 ? 'unknown version' : `missing ${missing}`);
  }
  if (typeof parsed.secret_key !== 'string' || parsed.parent_issue_cadence !== 'weekly') {
    throw corrupt('unknown secret_key or parent_issue_cadence');
  }
  if (!Number.isInteger(parsed.daily_cap) || (parsed.daily_cap as number) < 1) {
    throw corrupt('daily_cap must be a positive integer');
  }
  return parsed as PaperclipConfig;
}

export async function savePaperclipConfig(cfg: PaperclipConfig): Promise<void> {
  const filePath = paperclipConfigPath();
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  await atomicWriteFile(filePath, `${JSON.stringify(cfg, null, 2)}\n`);
}

export async function deletePaperclipConfig(): Promise<void> {
  await fs.rm(paperclipConfigPath(), { force: true });
}
