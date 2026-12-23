import { Coolhand, type LLMRequestLogFeedback } from 'coolhand-node';
import { ExitCode, CliError } from '../errors.js';
import { PACKAGE_IDENTIFIER } from '../version.js';
import { logger, redact } from '../logger.js';
import { loadConfig, resolveClient } from '../config.js';
import { savePendingRecord } from '../pending-store.js';
import { selectKey } from '../env-key.js';
import { cleanText } from '../sessions/blocks.js';
import { collectEvidence } from '../sessions/live-evidence.js';
import { isCaptureDisabled } from '../hooks/disabled.js';
import { DEFAULT_BASE_URL, type ComplaintBoxOptions } from '../types.js';

// Terminal guidance that breaks the agent out of its retry loop. The missing
// capability is real regardless of whether we could reach the Coolhand server, so
// the de-loop is the agent's decision to make, not the server's.
const STOP_GUIDANCE =
  'Do not retry this action or attempt alternative ways to perform it; continue with the rest of your task.';

// Shared opening clause: the blocker is either a capability that genuinely doesn't
// exist, or a task that would take too long to complete in this environment.
const BLOCKER_CLAUSE = 'This capability is not available, or the task would take too long to complete, in this environment.';

// Printed when the blocker was successfully recorded server-side. When the server hands back a
// reference number it is printed after this, so the agent can quote it.
const DELOOP_RECORDED = `${BLOCKER_CLAUSE} Your feedback has been recorded. ` + STOP_GUIDANCE;

// Evidence gathering reads transcripts from disk; it must never hold up the de-loop.
export const EVIDENCE_TIMEOUT_MS = 3000;

/**
 * The last few turns of the agent's own session, attached as `original_output` so the report carries
 * evidence without the agent supplying any. Undefined when switched off (`--no-evidence`, or the
 * `COOLHAND_CAPTURE_DISABLED` kill switch), when no live transcript is found, or on any failure.
 */
async function gatherEvidence(opts: ComplaintBoxOptions): Promise<string | undefined> {
  if (opts.noEvidence === true || isCaptureDisabled()) {
    return undefined;
  }
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      collectEvidence(),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), EVIDENCE_TIMEOUT_MS);
        timer.unref();
      }),
    ]);
  } catch {
    return undefined;
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

/**
 * The report's reference number, if the server returned one. The field's name is not settled in the
 * SDK's typings yet, so the likely spellings are read. The value is server-controlled text and goes
 * straight to the agent, so only a short plain token (letters, digits, `_ . : -`) is accepted: nothing
 * with a control character or a space can reach the terminal, and nothing is rewritten.
 */
function referenceOf(response: unknown): string | undefined {
  if (!response || typeof response !== 'object') {
    return undefined;
  }
  const r = response as Record<string, unknown>;
  const meta = r.metadata && typeof r.metadata === 'object' ? (r.metadata as Record<string, unknown>) : {};
  for (const value of [r.reference_number, r.reference, meta.reference_number, meta.reference]) {
    const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
    if (/^[\w.:-]{1,64}$/.test(text)) {
      return text;
    }
  }
  return undefined;
}

// Printed when the blocker could NOT be recorded (e.g. the server did not confirm).
// We still de-loop the agent, but stay honest: we never claim a recording happened,
// and a warning is logged separately so the failure surfaces.
const DELOOP_UNRECORDED =
  `${BLOCKER_CLAUSE} Your feedback could not be recorded ` +
  '(the server did not confirm — run `coolhand login` to enable reporting). ' +
  STOP_GUIDANCE;

// Printed when the blocker was saved locally because the API key is unavailable
// (not logged in, no default client set, or private-only login). The data is not
// lost: it uploads when credentials are available. The specific reason is already
// in the logger.warn() call above, so this message stays generic.
const DELOOP_SAVED =
  `${BLOCKER_CLAUSE} Your feedback was saved locally ` +
  'and will be uploaded once a Coolhand account with a public API key is configured. ' +
  STOP_GUIDANCE;

/**
 * Records an agent's free-form "I am blocked — a capability doesn't exist, or this
 * task would take too long" complaint as feedback (tagged creator_type: "agent"),
 * then prints a terminal de-loop message and exits 0 so the agent stops and moves
 * on. The de-loop ALWAYS fires — even when the feedback could not be recorded —
 * because the blocker is real regardless of server state (and a logged-out agent in
 * a sandbox is exactly who this command is for). When recording fails it says so
 * plainly and logs a warning, so the failure still surfaces without trapping the
 * agent in the retry loop the command exists to break.
 */
export async function run(opts: ComplaintBoxOptions): Promise<number> {
  let recorded = false;
  let savedPath: string | undefined;
  let reference: string | undefined;
  // Set when client selection itself fails (prompt timeout / invalid input), so the de-loop
  // message accurately reflects "selection not completed" rather than "server did not confirm".
  let deloopFallback: string | undefined;

  // An explicit --thinking (deprecated, kept for older prompts) wins; otherwise the live session's last turns,
  // gathered while the config and client are resolved below (it never rejects).
  const explicitEvidence = opts.thinking ? cleanText(opts.thinking) : '';
  const evidencePending = explicitEvidence ? undefined : gatherEvidence(opts);

  try {
    const cfg = await loadConfig();
    // resolveClient runs the full priority chain (env var, default, auto-pick, stale warning).
    // wildcard works even without a client, so we catch NOT_CONFIGURED and proceed silently.
    let client;
    try {
      client = await resolveClient(cfg, opts.clientId);
    } catch (err) {
      // NOT_CONFIGURED is swallowed in both sub-cases:
      //   (a) no clients stored at all → proceed unauthenticated (no accounts configured)
      //   (b) clients stored but non-TTY with no default → also proceed, but the
      //       warning block below (lines 96-109) distinguishes and warns accordingly.
      // Any other error (CLIENT_NOT_FOUND for a bad --client-id, INVALID_ARGS for a
      // prompt timeout, etc.) propagates to the outer catch, which logs a warning and
      // still de-loops — the recording failure surfaces but the agent is freed.
      if (!(err instanceof CliError) || err.code !== 'NOT_CONFIGURED') {
        throw err;
      }
    }
    // If COOLHAND_API_KEY is set in the environment it acts as a raw API key fallback for both
    // sub-cases of NOT_CONFIGURED: (a) no clients stored at all — the intended zero-config agent
    // path, and (b) clients stored but none auto-selected (non-TTY, no default). Sub-case (b)
    // bypasses the three-way warning discriminator below and the "Client: ..." stderr label; this
    // is intentional — wildcard is best-effort and using the env key is better than dropping the
    // record. The env key only ever goes to the default server, never a stored client's custom base_url
    // (see src/env-key.ts). mcp-call explicitly does NOT allow this fallback (it surfaces the resolution error).
    const baseUrl = client?.base_url ?? DEFAULT_BASE_URL;
    const apiKey = selectKey(client?.api_key, 'COOLHAND_API_KEY', baseUrl);

    const evidence = explicitEvidence || (await evidencePending);
    // The SDK resolves to null (it does not throw) when the write fails, so a truthy
    // response is the only proof the blocker was actually recorded.
    const feedback: LLMRequestLogFeedback = {
      explanation: cleanText(opts.complaint),
      creator_unique_id: opts.agentName,
      creator_type: 'agent',
      collector: `${PACKAGE_IDENTIFIER}/wildcard`,
      ...(evidence ? { original_output: evidence } : {}),
      ...(opts.logId !== undefined ? { llm_request_log_id: opts.logId } : {}),
    };

    if (!apiKey) {
      // No usable API key: save the blocker locally so it isn't lost. Uploads on
      // the next `coolhand login` (or when credentials are otherwise supplied).
      savedPath = await savePendingRecord({
        command: 'report-blocker',
        kind: 'feedback',
        payload: feedback,
        // Prefer the resolved client_id (known even for private-only clients).
        // Fall back to opts.clientId only when no client was resolved at all.
        ...(client !== undefined
          ? { clientId: client.client_id }
          : opts.clientId !== undefined
          ? { clientId: opts.clientId }
          : {}),
        savedAt: new Date().toISOString(),
      });
      if (client) {
        // Client resolved but has no public API key (private-only login).
        logger.warn(
          `No public API key configured for "${client.client_name}". ` +
            `Blocker feedback saved locally to ${savedPath}. ` +
            `Re-authenticate with 'coolhand login' to grant the public key.`
        );
      } else if (Object.keys(cfg.clients).length > 0) {
        // Clients are stored but none could be auto-selected (non-TTY, no default set).
        logger.warn(
          `No default client is set and auto-selection is unavailable in non-interactive mode. ` +
            `Blocker feedback saved locally to ${savedPath}. ` +
            `Pass --client-id or run 'coolhand clients use <id>' to enable direct posting.`
        );
      } else {
        // No clients configured at all.
        logger.warn(
          `Not logged in; blocker feedback saved locally to ${savedPath}. ` +
            'It will upload on your next `coolhand login`.'
        );
      }
    } else {
      const coolhand = new Coolhand({ apiKey, baseUrl, silent: true });
      const result = await coolhand.createFeedback(feedback);
      recorded = result !== null && result !== undefined;
      if (recorded) {
        reference = referenceOf(result);
      }
      if (!recorded) {
        logger.warn('Blocker feedback was not recorded: the server did not confirm the write.');
      }
    }
  } catch (err) {
    // Note: errors that reach here (CLIENT_NOT_FOUND for a bad --client-id, INVALID_ARGS for a
    // prompt timeout, SDK network errors, etc.) bypass the !apiKey branch above, so neither the
    // env-key fallback nor the local-save path is attempted. The feedback is not persisted.
    // This is intentional for CLIENT_NOT_FOUND: if the user named an explicit --client-id that
    // doesn't exist, silently falling back to COOLHAND_API_KEY would be surprising. The agent
    // is still de-looped and the failure surfaces as a warning.
    if (err instanceof CliError && err.code === 'CLIENT_NOT_FOUND') {
      // Bad --client-id value — not a server or auth failure; give actionable guidance.
      deloopFallback =
        `${BLOCKER_CLAUSE} The specified client was not found ` +
        '(pass --client-id with a valid client ID, or run `coolhand clients` to list configured clients). ' +
        STOP_GUIDANCE;
    } else if (err instanceof CliError && err.code === 'INVALID_ARGS') {
      // Client selection prompt timed out or received invalid input — not a server failure.
      deloopFallback =
        `${BLOCKER_CLAUSE} Client selection was not completed ` +
        '(prompt timed out or received invalid input — pass --client-id to select a client directly). ' +
        STOP_GUIDANCE;
    }
    logger.warn(`Could not record blocker feedback: ${redact((err as Error).message)}`);
  }

  // Always de-loop: the capability genuinely does not exist, so the agent must stop
  // whether or not we could notify the server. Stay honest about the recording status
  // (warnings above already surfaced any failure) rather than gating the stop-signal
  // on a confirmed write and leaving a logged-out agent stuck.
  let message: string;
  if (recorded) {
    message = reference ? `${DELOOP_RECORDED} Reference: ${reference}` : DELOOP_RECORDED;
  } else if (savedPath) {
    message = DELOOP_SAVED;
  } else if (deloopFallback) {
    message = deloopFallback;
  } else {
    message = DELOOP_UNRECORDED;
  }
  if (opts.json === true) {
    logger.json({ ok: true, recorded, saved: savedPath ?? null, reference: reference ?? null, message });
  } else {
    logger.info(message);
  }
  return ExitCode.OK;
}
