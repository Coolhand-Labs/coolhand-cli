# Paperclip integration

`coolhand paperclip install` adds Coolhand to a [Paperclip](https://docs.paperclip.ing) company as a non-LLM agent. A daily routine runs a command on your own machine, so the Paperclip server never has to be reachable from the internet. The command (`coolhand paperclip heartbeat`) turns Coolhand optimizations into issues for the coding agents you already run in Paperclip; your agents do the triage and the implementation.

`heartbeat` is delivered separately (#252); until it ships, the routine the installer creates fails on every run. This page covers `install`. It needs a Coolhand private key (`coolhand login --scope private`) and the [`coolhand-triage` skill](https://github.com/Coolhand-Labs/skills).

## Install

Install the CLI globally first. Paperclip runs the command from its own process, so the recorded path must keep existing: a temporary `npx` path is refused.

```bash
npm install -g coolhand-cli
coolhand login --scope private
coolhand paperclip install --lead-agent "Engineering Lead" --dry-run   # review the plan
coolhand paperclip install --lead-agent "Engineering Lead"
```

Run it on the machine that runs Paperclip, as the user that runs Paperclip. The agent command is the absolute path of the `coolhand` you ran (its `#!/usr/bin/env node` line needs `node` on the Paperclip server's PATH), and the saved settings live in that user's `~/.coolhand`. Run install again after moving or upgrading the CLI or Node: the recorded path is checked as drift and updated. One machine tracks one Paperclip company; installing into a second company works, but the saved settings then point at the new one (use `--uninstall --company` to remove the first).

Re-running is safe: it updates what drifted and creates nothing twice. The one thing every run does is write a new version of the secret, because Paperclip cannot return the stored value to compare with.

### Flags

| Flag | Meaning |
|---|---|
| `--lead-agent AGENT` | Required. The agent (id or name) that implements optimizations. It gets the imported skills (see `--skill`), and the Coolhand agent reports to it. |
| `--paperclip-url URL` | Paperclip server. Default `http://127.0.0.1:3100`, or the URL from a previous install. `http` is only accepted for localhost, because a board key is sent to it. |
| `--company ID\|NAME` | Company to install into. Optional when the server has only one. |
| `--project ID\|NAME` | Project for the routine and its issues. Default: create (or reuse) an open project named "Coolhand optimizations". Use an open project: the heartbeat cannot read the issues of a private one. |
| `--daily-cap N` | Most implementation issues the heartbeat opens per day. Saved for it. Default 3. |
| `--webhook` | Also add a webhook trigger to the routine. Its URL and secret are printed once. |
| `--skill NAME` | Skill to import from `Coolhand-Labs/skills` (repeatable; replaces the default, `coolhand-triage`). |
| `--dry-run` | Print every planned change and API call. Secret values are redacted. Nothing is written. |
| `--uninstall` | Remove what install created (see below). |
| `--allow-untested-version` | Continue on a Paperclip version outside the tested range. |
| `--client-id ID` | Which stored Coolhand client's private key to store in Paperclip. |
| `--json` | Machine-readable output. |

### Credentials

- **Paperclip.** A `local_trusted` server (the default of `paperclipai onboard`, loopback only) needs none. Any other deployment needs a board key in `COOLHAND_PAPERCLIP_BOARD_KEY` (create one with `paperclipai auth login`). It is sent only to the Paperclip URL and never written to disk. Do not use `PAPERCLIP_API_KEY`: inside an agent run that name holds the run token.
- **Coolhand.** The private key of the stored client (or `COOLHAND_PRIVATE_KEY` when no client is stored). It is never printed. It is stored as a Paperclip secret and bound to the Coolhand agent's environment as `COOLHAND_PRIVATE_KEY`, so it is injected only when that agent runs.

Creating agents and secrets is board-only in Paperclip; an agent cannot do either, which is why `install` is run by you and not by an agent.

## What gets created

| Object | Details |
|---|---|
| Secret `coolhand_private_key` | The private key above. Re-running replaces its value from the stored client. |
| Agent "Coolhand" | `process` adapter, no model. Command: the absolute path of this CLI, args `paperclip heartbeat`, working directory your home, 10 minute timeout. Reports to the lead agent. Paperclip's own timer heartbeat is off; the routine drives it. Install waits until Paperclip has verified the command and reports a clear error if it cannot run it; on a re-run it checks the command again and retries an agent left stuck in verification. The agent is found by its `managed_by: coolhand-cli` mark (so a rename in Paperclip does not lose it); an agent named "Coolhand" that install did not create is never touched, and install refuses to create its agent while one exists. |
| Project | "Coolhand optimizations" (open), unless `--project` names one. |
| Skills | Imported from `Coolhand-Labs/skills/<name>`. Paperclip records the commit at import time, so the skill does not move with `main`; update it explicitly in Paperclip. An already-imported skill is left alone. Attached to the lead agent, not to the Coolhand agent (it runs no model). |
| Routine "Coolhand optimization sync" | Assigned to the Coolhand agent, `coalesce_if_active`, `skip_missed`. A daily schedule trigger at 09:00 in your machine's time zone, plus a webhook trigger with `--webhook`. |
| `~/.coolhand/paperclip.json` | Company, project, lead agent, agent and routine ids, the secret's key name, the Coolhand server, the daily cap (default 3), the weekly parent-issue cadence, and the CLI and Paperclip versions. No credentials. |

The webhook is fired with `POST <url>` and `Authorization: Bearer <secret>`. Paperclip cannot show the secret again; rotate it in Paperclip if it is lost. Leaving `--webhook` off on a later run does not remove the trigger.

## Uninstall

```bash
coolhand paperclip install --uninstall [--company ID|NAME] [--dry-run]
```

Removes the routine's triggers, archives the routine (Paperclip has no routine delete), terminates and deletes the Coolhand agent, deletes the secret, and removes `paperclip.json` (when it belongs to the install being removed). Issues, the project and imported skills are left alone. If issues still reference the agent, Paperclip refuses to delete it: it stays terminated and inert, and a later install creates a fresh agent.

## Version support

Paperclip has no API versioning, so the only compatibility check is its version from `GET /api/health`. This CLI was tested against `2026.1023.0`; anything else (older, newer, or a pre-release channel) stops with an error before any change unless you pass `--allow-untested-version`. The range is raised only after re-running the probes in the [Paperclip spike](https://github.com/Coolhand-Labs/coolhand-cli/pull/256) against the new version. The HTTP access lives in one module, `src/paperclip/client.ts`, which `paperclip heartbeat` also uses.

## Known limits

- **The key is readable by the Paperclip host.** The private key is encrypted at rest, masked in run logs and injected only into the Coolhand agent, but the agent's process and anything running as the Paperclip server's user can read it. The local encrypted store keeps its master key beside the data; use an external secret provider for a shared server.
- **Do not rely on agent permission flags for isolation.** On the tested version they did not restrict what other agents could do.
- **The host environment is inherited.** A `COOLHAND_*` variable exported in the shell that started Paperclip is visible to every process agent.
- **Skills are statically scanned on import.** Paperclip skips a skill whose files contain patterns such as `bash -c`, `node -e`, `eval` or a `curl` piped to a shell. Install fails with Paperclip's reason instead of continuing without the skill.
- **Skill attachment depends on the lead agent's adapter.** Paperclip may report that an adapter does not support skill sync; install prints that warning.
- **Approval.** If the company requires board approval for new agents, approve the Coolhand agent in Paperclip before the routine can run.
- **Not yet covered:** a board key against an authenticated (non-`local_trusted`) deployment, Paperclip versions after `2026.1023.0`, and the full loop with a real coding agent were not tested.
