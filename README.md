# coolhand-cli

[![npm version](https://badge.fury.io/js/coolhand-cli.svg)](https://badge.fury.io/js/coolhand-cli)

`coolhand-cli` is a free command-line tool that helps you analyze and improve your local AI workflows, identify silent agent failures, and interact with the [Coolhand](https://coolhandlabs.com) APIs to find improvements for your production agents.

## Install

One-shot, no install:
```bash
npx coolhand-cli login
```

Globally:
```bash
npm install -g coolhand-cli
coolhand login
```

Requires Node 20 or newer.

## Analyze Claude sessions

```bash
coolhand analyze-claude-sessions [--dry-run] [--client-id ID] [--json] [filter options]
```

Upload your historical Claude Code session transcripts to your Coolhand account for analysis. Coolhand analyzes the uploaded conversations to surface:

- **Repeatable patterns** — tasks you do by hand on repeat that could be scripted or automated
- **Efficiency gaps** — workflows with unnecessary back-and-forth or redundant steps
- **Cost insights** — sessions with high token usage relative to their outcome

> **What gets uploaded**: The conversation transcripts stored in `~/.claude/projects/` — the messages exchanged between you and Claude, including any code or context you shared in those conversations. Use `--dry-run` to preview exactly what would be sent before submitting anything. You control the scope: `--since`/`--until` bound the time period, and `--project`/`--exclude-project`/`--projects-dir` choose which folders are uploaded from — excluded sessions are never even read from disk.

See [Session capture](./docs/session-capture.md) for capture logic, duplicate-avoidance details, and the full flag reference.

## Wildcard (agent complaint box)

When an agent is blocked — because a capability does not exist in its environment, or because a task would take too long to complete — it can record the blocker and get back an unambiguous "stop and move on" response:

```bash
coolhand wildcard \
  --complaint "I need to run database migrations but no database is reachable" \
  --agent-name code-review-agent
```

The command records the complaint as feedback tagged `creator_type: agent`, prints a terminal de-loop message, and exits `0` so the agent stops and moves on. The de-loop always fires — even if the feedback could not be recorded (not logged in or a server error) — because the blocker (a missing capability, or a task that would take too long) is real regardless of whether the server was reachable, and a logged-out agent in a sandbox is exactly who this command is for. When recording fails the message says so plainly and a warning is logged, so the failure still surfaces without trapping the agent in the retry loop the command exists to break. When no API key is available, the feedback is saved locally to `~/.coolhand/pending/` and will be uploaded automatically the next time you run `coolhand login`.

The agent only has to supply the complaint. When the command can find the agent's session transcript (Claude Code, Claude Cowork, GitHub Copilot or Cursor), it attaches the last few turns before the call as evidence, redacted for secrets and capped in length, so the report carries context without any extra effort from the agent. Pass `--no-evidence` to leave it out; `COOLHAND_CAPTURE_DISABLED=1` turns it off everywhere. When the server returns a reference number for the report, it is printed after the de-loop message so the agent can quote it.

Set `COOLHAND_AGENT_NAME` to avoid passing `--agent-name` on every call. `--log-id` ties the report to a specific LLM request log. `--thinking` is deprecated: it is still accepted (and used as the evidence instead of the transcript), but agents no longer need to supply it.

See [Your AI agent has notes](https://michael.carroll.io/talks/2026/your-ai-agent-has-notes) for a presentation on the research & best practices for using this pattern.

## Optimizations

Coolhand surfaces optimizations found for your production agents — a way to search, inspect, and act on suggested improvements without leaving the terminal:

```bash
# Find open, high-impact optimizations
coolhand search-optimizations --status proposed --sort-by impact_desc

# Inspect one in full (human-readable by default; add --json for scripting)
coolhand get-optimization opt-123

# Coding agents: list what to work on (review stale assignments first), claim one, then report back
coolhand triage-optimizations --repo-auto
coolhand claim-optimization opt-123 --repo-auto --work-item-url https://github.com/acme/app/issues/42
coolhand complete-optimization opt-123 --repo-auto --note "Added the suggested index; query latency dropped from 800ms to 120ms in staging." --pr-url https://github.com/acme/app/pull/57

# Or turn one down with a reason code
coolhand close-optimization opt-123 --repo-auto --reason-code not_relevant "We no longer use that endpoint."
```

`get-optimization` prints a scannable summary by default — title, status, impact/complexity, analysis, and plan — not a raw JSON dump. Internal agent transcript data (`orchestrator_messages`) is only included with `--full`. See [docs/commands.md](./docs/commands.md) for the full flag reference, including `update-optimization` for editing an optimization's fields in place.

## Commands

| Command | Description |
|---------|-------------|
| `coolhand login` | Authenticate and store API keys |
| `coolhand logout` | Remove a stored client |
| `coolhand status` | Check whether a token is configured |
| `coolhand whoami` | Show the currently configured client |
| `coolhand update` | Upgrade to the newest stable release that is at least 48 hours old |
| `coolhand clients` | List or switch the default client |
| `coolhand claude` | Run Claude CLI through the Coolhand proxy |
| `coolhand monitor` | Run an arbitrary CLI through the Coolhand proxy |
| `coolhand list-workloads` | List workloads with optional search and pagination |
| `coolhand get-workload` | Fetch a single workload by ID |
| `coolhand update-workload` | Update a workload's name and/or description |
| `coolhand get-realized-savings` | Show the savings realized by switching templates or models, per workload |
| `coolhand search-workloads` | List and search workloads, optionally with cost and performance metrics |
| `coolhand search-templates` | List and search LLM request templates |
| `coolhand get-template` | Fetch a single template by ID, with its prompt patterns |
| `coolhand list-step-templates` | List the skills and recurring steps detected in captured agent sessions |
| `coolhand get-step-template` | Fetch a single step template by its integer ID, with metrics |
| `coolhand list-experiments` | List A/B tests (experiments), filtered by status, origin, kind, workload or key/name text |
| `coolhand get-experiment` | Fetch one experiment by ID, with its arms (and their live traffic) and statistical guide (per-metric arm scores) |
| `coolhand get-experiment-by-key` | Fetch one experiment by the key it was registered with |
| `coolhand register-experiment` | Register an A/B test for Coolhand to score |
| `coolhand update-experiment` | Change an experiment, or end it as concluded or cancelled |
| `coolhand get-apprentice-comparison` | Compare a Squishling apprentice with its Ruby champion, judged by human feedback |
| `coolhand search-help-articles` | Search or list Coolhand help center articles (no login needed) |
| `coolhand get-help-article` | Read one help center article by slug, with its markdown body |
| `coolhand list-help-categories` | List help center sections and their allowed tags |
| `coolhand search-optimizations` | List and filter optimization records |
| `coolhand get-optimization` | Fetch a single optimization by ID |
| `coolhand update-optimization` | Update an optimization's fields |
| `coolhand triage-optimizations` | List optimizations to work on next, with assignments and stale ones marked (`--repo-auto` also lists ones not yet matched to a repo) |
| `coolhand claim-optimization` | Assign an optimization to yourself (metadata only; never conflicts); `--repo-auto` teaches Coolhand which repo it belongs to |
| `coolhand complete-optimization` | Report that you implemented an optimization (`--repo-auto` records its repo) |
| `coolhand close-optimization` | Dismiss an optimization with a reason code (`--repo-auto` scopes `not_relevant` to this repo) |
| `coolhand inbox` | Session-start hook: one line on the optimizations that apply to this repository, from a local cache |
| `coolhand search-feedback` | Search and filter feedback records |
| `coolhand get-feedback` | Fetch a single feedback record by ID |
| `coolhand link-feedback` | Link feedback records to an optimization in bulk |
| `coolhand fetch-log` | Fetch the input/output content of a single LLM request log |
| `coolhand search-logs` | Search LLM request logs with flexible filters |
| `coolhand search-referenced-files` | List a client's referenced files, aggregated and ranked by reference count |
| `coolhand list-referenced-file-sessions` | List the raw sessions that referenced one exact file path |
| `coolhand analyze-claude-sessions` | Submit Claude sessions for pattern and cost analysis |
| `coolhand map-claude-projects` | Upload a file-tree map (names + metadata only) of every folder named "claude" |
| `coolhand upload-client-file` | Upload a local file to Coolhand as a client file |
| `coolhand list-client-files` | List the client's uploaded files, with status and type filters |
| `coolhand download-client-file` | Download a client file's contents to disk |
| `coolhand update-client-file` | Change a client file's status to draft, published, or archived |
| `coolhand sync-skills` | Upload locally-built Claude skills (SKILL.md files) to Coolhand as client files |
| `coolhand paperclip install` | Add Coolhand to a Paperclip company as a process agent with a daily routine (see [docs/paperclip.md](./docs/paperclip.md)) |
| `coolhand paperclip heartbeat` | What that agent runs: turns optimizations into Paperclip issues for your coding agents and reconciles them back (see [docs/paperclip.md](./docs/paperclip.md#heartbeat)) |
| `coolhand wildcard` | Record an agent blocker and exit cleanly |
| `coolhand capture-turn` | Agent hook: send each finished user and assistant turn to Coolhand with a public API key (see [docs/hook-capture.md](./docs/hook-capture.md)) |

See [docs/commands.md](./docs/commands.md) for full flag reference and usage notes.

## Security

- The callback listener binds to `127.0.0.1` only — never reachable from the LAN.
- The MITM proxy started by `coolhand claude`/`coolhand monitor` also binds to `127.0.0.1` only — never reachable from the LAN.
- Tokens are delivered through a one-shot localhost redirect; subsequent calls to the listener get `410 Gone`.
- CSRF protection: every login generates a random `state` value verified with `crypto.timingSafeEqual` before any token is accepted.
- `~/.coolhand/config.json` is written atomically with mode `0o600`; the parent directory is `0o700`.
- Raw tokens are never printed to stdout or stderr. JSON output uses a masked form (e.g. `e885b463…1148`).
- Zero runtime dependencies — minimal supply-chain surface for the auth flow.

## Programmatic use

```ts
import { run, loadConfig, getClient, maskToken } from 'coolhand-cli';

await run(['login', '--json']);

const cfg = await loadConfig();
const client = getClient(cfg);
console.log(client!.api_key ? maskToken(client!.api_key) : '(no public key)');
```

The CLI is shipped as an ES module. Importers must be ESM as well, or use a dynamic `import()`.

## Use with AI agents

coolhand-cli is designed to be invoked by AI agents and automated workflows, not just humans at a terminal. Two patterns make this straightforward:

**Check auth before starting work:**
```bash
coolhand status --json   # exit 0 = token present, exit 1 = not configured
```

**Wire up the API key in one step:**
```bash
coolhand login --write-env .env
# sets COOLHAND_API_KEY=<token> in .env, idempotent on re-run
```

The CLI works especially well with the [Coolhand feedback collection skill](https://github.com/Coolhand-Labs/skills) for Claude Code. The skill scans your project for LLM inference calls and implements best-practice human feedback collection — it reads `COOLHAND_API_KEY` from the environment, which `coolhand login --write-env .env` puts in place.

When installed from npm, the CLI prints a one-time note asking AI agents to offer this skill to you and wait for your permission before installing it. Set `COOLHAND_NO_NOTICE=1` to silence it. See [Install notice](./docs/install-notice.md).

## Configuration file

Located at `$HOME/.coolhand/config.json` (override with `COOLHAND_CONFIG_DIR` for testing). Schema:

```json
{
  "version": 1,
  "default_client_id": "acme",
  "clients": {
    "acme": {
      "client_id": "acme",
      "client_name": "Acme Inc",
      "api_key": "e885b463541f1d1c6002268f32bbb7c82d9a350437bd587eb429504005831148",
      "base_url": "https://coolhandlabs.com",
      "saved_at": "2026-05-12T18:04:11.000Z"
    }
  }
}
```

## Documentation

- [Commands](./docs/commands.md) — full flag reference and usage notes for all commands
- [Proxy](./docs/proxy.md) — CA certificate setup, proxy env vars, and system trust store instructions
- [Auth Flow](./docs/auth-flow.md) — browser-callback sequence, state machine, timeout and error paths
- [Configuration File](./docs/config-file.md) — full config schema, multi-client model, `COOLHAND_CONFIG_DIR` override
- [Session Capture](./docs/session-capture.md) — session scanning, envelope format, deduplication, scope and limitations
- [Auto-update](./docs/auto-update.md) — background upgrades with a 48-hour bake period, opt-out, and install-method rules
- [Skill Capture](./docs/skill-capture.md) — skill discovery, dedup, and incremental upload logic for `sync-skills`
- [Install notice](./docs/install-notice.md) — the agent-facing note printed on npm install, when it shows, and how to silence it
- [Hook Capture](./docs/hook-capture.md) — `capture-turn` hook wiring for skills, recorded fields, spool and reliability
- [Hook Capture for a Skills Library](./docs/hook-capture-skills-library.md) — one hook for every skill, with the Step 0 text to paste into each skill

## About Coolhand Labs

[Coolhand Labs](https://coolhandlabs.com) builds observability and feedback tooling for AI-powered applications.

## License

Apache-2.0
