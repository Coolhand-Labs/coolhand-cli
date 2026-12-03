# Paperclip spike: API assumptions for the Coolhand process agent

Findings for [#250](https://github.com/Coolhand-Labs/coolhand-cli/issues/250). They feed `coolhand paperclip install` (#251) and `coolhand paperclip heartbeat` (#252).

## What was tested

| | |
|---|---|
| Paperclip | `paperclipai` / server `2026.1023.0`, run with `npx paperclipai run`, `deploymentMode: local_trusted`, embedded Postgres |
| Newer releases | stable `2026.1117.0`, plus beta, nightly and canary channels exist. **Not tested**: re-run the probes against the version you pin. |
| Host runtime | the server ran on Node 24.20 (the package requires Node >= 24.11), npm 11 |
| Method | A throwaway company with two `process` agents, a project, a routine with a schedule trigger and a webhook trigger, and a dummy secret. A generic "job runner" script was the process command, so every API call below was made **with the real run JWT** (`PAPERCLIP_API_KEY`) of a real run. The company and everything in it was deleted afterwards. |
| Sources | The OpenAPI document (`GET /api/openapi.json`), the agent skill and references shipped in the server package (`skills/paperclip/SKILL.md`, `references/routines.md`, `references/company-skills.md`, `references/api-reference.md`), the server source, and <https://docs.paperclip.ing>. |

Everything marked **verified**, or under a "(verified)" heading, was observed against the live instance unless a sentence says it comes from the docs or source. Anything marked **unverified** was read from docs or source only.

## Summary

| # | Question | Answer |
|---|---|---|
| 1 | Process agent creates issues for other agents, and sub-issues? | **Yes** (verified). Details and caveats below. |
| 2 | Read comments and status changes on issues it created? | **Yes** (verified), and on any issue in the company. |
| 3 | Install-time calls that need a board credential | Create the process agent, create/bind secrets, create the routine for another agent. Agents get 403/401. |
| 4 | Company skill from `Coolhand-Labs/skills`? | **Yes**, imported straight from GitHub, pinned to a commit. A static scan rejects some content. |
| 5 | Host runtime | Node 24 on `PATH`; use an absolute path to a globally installed `coolhand`. Plain `npx pkg@ver` **breaks** inside a process agent. |
| 6 | Routines | Schedule plus webhook on one routine works. `coalesce_if_active` only coalesces while a run is live. The agent must close its own run issue. |
| 7 | Version endpoint | `GET /api/health` returns `version` / `serverVersion` (no auth in `local_trusted`; see section 7). |
| 8 | Secrets | Encrypted at rest, bound to the agent as an env reference, injected at run start, masked in run logs. Caveats below. |
| 9 | Finding "the Paperclip issue for optimization X" | `idempotencyKey` on create plus a marker line in the description searched with `?q=`. |

## 1. Creating issues for other agents (verified)

With only the run JWT of a `process` agent (default permissions):

- `POST /api/companies/{companyId}/issues` with `assigneeAgentId` set to another agent returns `201`. The issue shows `createdByAgentId` of the caller.
- A sub-issue under a parent the agent created works two ways: the same endpoint with `parentId`, or `POST /api/issues/{parentId}/children`. Both return `201` with the other agent as assignee.
- The new issue wakes its assignee (an `issue_assigned` run).
- `GET /api/companies/{companyId}/issues?parentId=...` lists the children.

Caveats that change the design:

- **Default parent.** If the run is attached to an issue (a routine run issue), a created issue **without `parentId` is silently parented to the run issue**. Send `"parentId": null` for a top-level issue, or set the parent you want.
- **Assigning to a paused agent fails** with `409 Cannot assign work to a paused agent`. Handle it and report it, do not retry.
- **Agents cannot create `process` agents**: `403 Agent keys cannot configure host-executed process adapters`. That alone puts agent creation on the board side.
- **The permission flags did not restrict anything on this instance.** With `canCreateAgents`, `canCreateSkills` and `canAssignTasks` all set to `false` via `PATCH /api/agents/{id}/permissions`, the run could still create issues for other agents, import skills and `PATCH` another agent's title. The source allows `tasks:assign` for active same-company agents in the standard trust mode regardless of those flags; `trustPreset` (`low_trust_review`) on the same endpoint is the restrictive setting, and it was **not tested**. Enforcement in authenticated mode is also **unverified**. Do not describe these flags as a least-privilege control in the docs.
- Because assigning to others was allowed, the "self-assign plus @mention" fallback was not needed. For the record, per the shipped docs an @-mention is context only and never wakes or assigns anyone, so it is not a substitute for assignment.

## 2. Reading comments and status (verified)

The run JWT can read the issues of its company that it is allowed to see, not only the ones it created (the source returns 404 for private issues and private projects, so create the project with open visibility):

- `GET /api/issues/{id}` returns `status`, `completedAt`, `assigneeAgentId`, `parentId`, `createdByAgentId`.
- `GET /api/issues/{id}/comments` returns user, agent and system comments (default order is newest first; `?after=<commentId>&order=asc` gives an incremental feed).
- `GET /api/issues/{id}/activity` records status changes (`issue.updated` with the new status), comments and creation.
- `GET /api/issues/{id}/work-products` is where an implementing agent records a PR (`pull_request`, with a top-level `url`). It was empty in the test because no LLM agent ran, so the PR-link flow itself is **unverified**. Parse both work products and comments for the PR URL.
- A board comment and a board status change to `done` were both visible to the next run.

**Writes are more restricted than reads.** Commenting on or patching an issue other than the run's own issue is a "cross-issue write":

- It needs a run that is **attached to an issue**. A run started on demand (`POST /api/agents/{id}/heartbeat/invoke`, no issue) gets `403 cross_issue_influence_run_context_required`. Routine-fired runs are issue-attached, so they are fine.
- Every write needs the `X-Paperclip-Run-Id: $PAPERCLIP_RUN_ID` header.
- A cap of **20 cross-issue writes per run** applies (HTTP 429 when exceeded; enforced since 2026-08-11 per the source, not exercised). Writes to the run's own issue are exempt, so closing the run issue never counts. Creating issues was not counted in the activity log; comments, patches and renames were. Cap the stale-assignment comments a heartbeat posts, and continue next heartbeat.

## 3. Install-time calls and credentials

Tested as the agent (run JWT) in `local_trusted` mode:

| Call | Agent run JWT |
|---|---|
| Create a `process` agent | 403, board only |
| `POST /companies/{id}/secrets` | 403 `Board access required` |
| `GET /companies/{id}/secrets` (list) | 403 board only; `GET .../secrets/catalog` (id, name, key, status, no values) is open to agents |
| Create a routine assigned to another agent | 403 `Agents can only manage routines assigned to themselves` |
| `POST /api/board-api-keys` | 401 board authentication required |
| Import a company skill | allowed (default `canCreateSkills`) |

So the installer needs a **board credential** for: create the agent, create the secret, bind it to the agent, create the project (a routine requires `projectId`), create the routine and triggers, and set permissions.

How the board credential is obtained:

- **`local_trusted`** (the default `paperclipai onboard` setup, loopback only): no credential. Loopback requests are an implicit board user (`source: local_implicit`). Verified.
- **Authenticated deployments**: the server accepts a board session or a board API key (`Authorization: Bearer <key>`, actor source `board_key`). The Paperclip CLI creates one with `paperclipai auth login` (or `paperclipai connect --persona board`), which runs a browser challenge flow (`/api/cli-auth/challenges`). **Unverified**: no authenticated instance was available.

Design for #251: accept `--api-url` (default `http://127.0.0.1:3100`) and a board key from a variable other than `PAPERCLIP_API_KEY` (inside a process agent that name is the run JWT, and the server forbids setting it from config), for example `COOLHAND_PAPERCLIP_BOARD_KEY`; with no key, probe `GET /api/health` and, if `deploymentMode` is `local_trusted`, proceed without one. Otherwise fail with the `paperclipai auth login` instruction. Never write the board key to disk.

## 4. Company skills from GitHub (verified)

`POST /api/companies/{companyId}/skills/import` accepts a GitHub source and pins it:

- `{"source": "Coolhand-Labs/skills"}` imports every skill in the repo. Each is recorded with `sourceType: github` and `sourceRef` set to the commit SHA at import time.
- `{"source": "Coolhand-Labs/skills/wildcard-tool"}` imports one skill (`org/repo/skill-name`).
- A `https://github.com/.../tree/main/skills/<name>` URL returned `422 skill_source_github_read_failed` for an existing skill. Use the `org/repo/skill` form.
- Updates are explicit (`skills check`, `skills update`, `GET .../skills/{id}/update-status`, `POST .../install-update`), so the installed skill does not move with `main`.
- **A static scan rejects content.** One skill in `Coolhand-Labs/skills` was skipped with `Remote-fetch or dynamic execution pattern is not allowed`, because its SKILL.md contained a `node -e "..."` snippet. The scanner covers every text file in the skill, not only SKILL.md, case-insensitively. Error-severity rules: `curl|wget ... | sh|bash`, `bash -c`, `sh -c`, the word `eval`, `python -c` and `node -e`; and a second rule that rejects `cat`, `printenv`, `env` or `grep` followed within about 160 characters by `API_KEY`, `TOKEN`, `SECRET`, `.npmrc`, `.ssh/` and similar, then `curl`, `wget`, `nc` or `scp` within another 160, so keep key-name mentions and `curl` examples well apart. Network references and env-variable mentions alone only warn. The GitHub source reader also skips a skill package that contains a symlink or submodule, a file over 1 MB, two `SKILL.md` files in one directory, or a non-UTF-8 `SKILL.md`; the reason appears in `warnings` as `<path>: <message>`. **The `coolhand-triage` skill and the Paperclip setup docs must avoid these strings** (including in prose) or the import silently skips them. Check the `warnings` array in the import response.

Design for #251: import by `org/repo/skill`, check `warnings` and fail loudly when a skill was skipped. Importing makes the skill available to the company; it is only used once attached with `POST /api/agents/{agentId}/skills/sync` (`{"mode": "add", "desiredSkills": [...]}`). The Coolhand process agent runs no LLM and does not read skills. **The skill belongs on the implementing (engineering-lead) agents**, so `install` needs a way to name those agents (`--attach-to <agent>`), or print the exact sync call.

## 5. Host runtime for the process command

The `process` adapter runs `command` + `args` in `cwd` as a child of the Paperclip server. Observed:

- The child inherits the server's environment (except the `PAPERCLIP_*` agent-identity variables, which are replaced by the run's own). `PATH`, and anything the user exported in the shell that started Paperclip, is visible to **every** process agent. That includes `COOLHAND_*` variables if they were exported in that shell.
- `command: coolhand` resolved through `PATH` and ran (`0.14.0`). An absolute path works too. A missing command fails the run with an error that lists the whole `PATH`.
- `adapterConfig.env.PATH` is honoured, so a pinned toolchain can be put first. Note that `PATCH /api/agents/{id}` merges `adapterConfig`, so a stale `env` key persists until you send `"env": {}`; the source also supports `replaceAdapterConfig: true` on that PATCH (**untested**), which install re-runs should use.
- **`npx coolhand-cli@0.14.0 --version` fails** (`sh: coolhand-cli@0.14.0: command not found`) when Paperclip was started through `npx paperclipai run`, most likely because the child inherits `npm_config_package` and other `npm_*` variables from that launch (the env listing shows them). `npx --yes -p coolhand-cli@0.14.0 coolhand --version` works, but needs network and the npx cache at run time.
- The default `cwd` is the server's working directory; it must exist.
- The server needs Node 24; the CLI declares Node >= 20, which is compatible.

Recommendation: `paperclip install` resolves the absolute path of the running `coolhand` binary (the global install) and stores it as `command`, with `args: ["paperclip", "heartbeat"]` and an existing `cwd`. Pinning means installing that exact version globally; the heartbeat should compare its own version with the one recorded at install and warn on drift. Fall back to `npx --yes -p coolhand-cli@<version> coolhand ...` only when no global install exists, and print that it needs network at run time.

## 6. Routines (verified)

- One routine takes several triggers. A `schedule` trigger (`cronExpression`, `timezone`; `nextRunAt` is computed) and a `webhook` trigger coexisted, and both fired. A schedule set to every minute fired within about 15 seconds of the minute.
- A webhook trigger (`signingMode: bearer`) returns its URL and secret **once**, in `secretMaterial` of the create response. Firing is `POST /api/routine-triggers/public/{publicId}/fire` with `Authorization: Bearer <secret>`; a missing or wrong token gets `401`. The reply is `202` with a routine-run record whose `triggerPayload` holds the request body. `POST /api/routine-triggers/{id}/rotate-secret` replaces the secret.
- Each fire creates an **execution issue** (`originKind: routine_execution`) assigned to the routine's assignee, here the process agent, and wakes it (`issue_assigned`).
- **`coalesce_if_active` only coalesces while a run is live.** A second webhook fire during the 25-second run came back `status: coalesced` and linked to the first run's issue (no new issue); per the source, coalescing only matches fires with an identical payload and dispatch fingerprint (**unverified**). Fires after the process had exited created a new issue **even though the previous issue was still `in_progress`**.
- **A process agent that exits 0 without a comment is run again, once.** (Per the source this is a compatibility path and may change; a non-zero exit is not retried this way, so close the issue on error paths too.) A few seconds after the first run ends on an assigned issue, Paperclip starts another run with wake reason `missing_issue_comment` (`invocationSource: automation`). Closing the run issue in the first run (`PATCH /api/issues/{id}` with `{"status": "done", "comment": "..."}`) prevents the second run. Every routine fire was run twice until the job did this.
- Unclosed run issues stay `in_progress` indefinitely and pile up (three after three fires).
- The process adapter does **not** export `PAPERCLIP_TASK_ID` or `PAPERCLIP_WAKE_REASON`. The env has `PAPERCLIP_API_URL`, `PAPERCLIP_API_KEY`, `PAPERCLIP_COMPANY_ID`, `PAPERCLIP_AGENT_ID`, `PAPERCLIP_RUN_ID` and some runtime-tool variables. Find the run's issue with `GET /api/heartbeat-runs/{PAPERCLIP_RUN_ID}` (`issueId`; `null` for an on-demand run), or, as a fallback, `GET /api/agents/me/inbox-lite` and take the item whose `activeRun.id` equals `PAPERCLIP_RUN_ID`.
- The run JWT is valid for 48 hours (`exp - iat = 172800`), well beyond a heartbeat.

## 7. Version check (verified)

In `local_trusted` mode `GET /api/health` needs no auth and returns `status`, `version`, `serverVersion`, `commit`, `deploymentMode`, `bootstrapStatus` (verified). In an `authenticated` deployment the source returns the full body only to a board or agent caller, so send the board key or run JWT, and expect no `version` without one (**unverified**); `commit` is then the only signal without a credential. The version is calendar-based (`YYYY.MMDD.N`; pre-release channels add `-beta.0`, `-nightly.N`, `-canary.N`). `GET /api/openapi.json` has `info.version: "1.0.0"` and a 815-path surface, so it says nothing about compatibility. No version header is sent. There is no API-version negotiation, so a minimum tested version string is the only gate.

## 8. Secrets: storage, exposure, protection (verified unless noted)

- **Storage.** `POST /api/companies/{id}/secrets` (board only) with `provider` `local_encrypted` (default; encrypted at rest with a key file in the instance's `secrets` directory), or `aws_secrets_manager`, `gcp_secret_manager`, `vault`. Secrets are company-scoped, versioned (`version: latest` or a number) and have a lowercased `key`. There are also per-user secrets (`user_secret_ref`).
- **Exposure to a process agent.** Bind with `PATCH /api/agents/{id}` and `adapterConfig.env.COOLHAND_API_KEY = {"type": "secret_ref", "secretId": "<id>", "version": "latest"}`. The server resolves it at run start and injects it as an env var. The injected value overrode a same-named variable inherited from the host. `PAPERCLIP_API_KEY` can never be set from config.
- **Protection from other agents.**
  - Reading the agent record (also by another agent) shows only the reference; inline `plain` env values are shown as `***REDACTED***`.
  - Another agent's `GET /api/agents/me/secrets` listed nothing, and `POST /api/agents/me/secrets/{key}/value` returned `403 Secret access is not granted for this agent`.
  - The bound agent can fetch its own value through the API, but only by the secret `key`, not the env name. Long-lived agent keys are denied by the docs (**unverified**).
  - Agents can list the company secret catalog (id, name, key, status). They cannot list or modify secrets (`Board access required`).
  - Every fetch and injection is recorded in `GET /api/secrets/{id}/access-events` (board only).
- **Protection from logs.** A child that printed the secret value to stdout showed `***REDACTED***` in the stored run log. The run record carries a manifest of env key **names** only. The value did not appear in the run record, events or log.
- **Caveats.**
  - The child process and anything it spawns hold the plaintext. A `coolhand` command that logs its key would leak it; only exact-value masking protects the run log.
  - **The host environment is inherited.** If the user exported `COOLHAND_API_KEY` or similar in the shell that started Paperclip, every process agent sees it. If the secret binding is missing, the CLI would silently use that key. `paperclip install` should say so, and `paperclip heartbeat` cannot tell a bound key from an inherited host key by looking at the environment, so it should confirm the binding exists via `GET /api/agents/me/secrets` and refuse to run otherwise. That list shows the secret `key`, `delivery` (`env` or `both` for an env binding) and no env var name, so install should record the secret key name; the endpoint needs a run-bound JWT and fails closed otherwise. Whether the bound agent's own list includes an `adapterConfig.env` binding was **not probed** (only a non-bound agent's empty list was).
  - Company exports omit referenced secret values (per the public docs, unverified).
  - `local_encrypted` keeps its master key beside the data on the same host; for anything shared use an external provider.

## 9. Finding "the Paperclip issue for optimization X"

There is no custom field, external id or settable `originKind`/`originId` on an issue (the server owns the origin; agent-created issues are `manual`). What works (verified unless a sentence says it is from the source):

1. **`idempotencyKey` on `POST /api/companies/{id}/issues`** (up to 255 characters per the source). A repeat with the same key returns `200` and the **original** issue; a first call returns `201`. It replays across separate runs and after the issue was cancelled (the cancelled issue comes back). **Keys are retained for 7 days** (`ISSUE_CREATE_IDEMPOTENCY_KEY_RETENTION_DAYS` in the source) and scoped per company, so after a week the same key creates a duplicate. Treat the key as a short-term guard against races and retries, and the marker search below as the real existence check. Use `coolhand-optimization:<id>`. A `200` means an existing issue was returned; do not infer why from the status alone, read `deduplicated` and `deduplicationReason` in the body (`idempotency_key` or `recent_open_title`).
   - **Title duplicate guard.** Unless `allowDuplicate: true` is sent, a create with an explicit title also returns an existing issue (`200`, `deduplicationReason: recent_open_title`) when an open issue with the same parent (null counts) and the same normalized title was created in the last 48 hours (source; the 7-day key retention and this guard were not probed). Two optimizations with the same generic title would collapse onto one issue, so put the optimization id in the title or send `allowDuplicate: true` (the idempotency key still applies).
2. **The marker line in the description** (`Coolhand-Optimization: <id>`) and `GET /api/companies/{id}/issues?q=Coolhand-Optimization%3A+<id>`. Full-text search covers title, identifier, description and comments, and finds `done` and `cancelled` issues too (`status` filter combines with `q`). A bare id also matched, so matching is not exact (id 12 may also match 123): confirm the exact marker line in each returned description. This is the primary lookup, and it also covers issues that humans created.

So no `work_item_ref` column is needed on the Coolhand side: the optimization's own `work_item_url` plus the key and marker are enough. Because the replay returns cancelled issues, the heartbeat must read the returned `status` and map `cancelled` to a Coolhand dismissal instead of re-creating the issue.

## Design changes

### `coolhand paperclip install` (#251)

1. Auth as in section 3: `--api-url`, board key from the environment (a dedicated variable name), `local_trusted` needs none. Do not persist the key.
2. Create or update (look up by name, so re-running is safe) the process agent: `adapterType: process`, absolute `command`, `args: ["paperclip", "heartbeat"]`, existing `cwd`, a `timeoutSec` (the default is none, and a hung heartbeat keeps its run live so later fires coalesce into it), `env.COOLHAND_API_KEY` as a `secret_ref`, and an explicit `runtimeConfig.heartbeat.enabled: false` (the default; the routine drives the agent).
3. Create the secret from the client's private key (board call), and tell the user it is also visible to anything that runs as the Paperclip server's user.
4. Create or reuse a project (required for routines), then the routine: assignee the process agent, `concurrencyPolicy: coalesce_if_active`, `catchUpPolicy: skip_missed`, a schedule trigger, and an optional webhook trigger. Print the webhook URL and secret once, and say it cannot be read back (only rotated).
5. Import skills with `org/repo/skill` sources, surface `warnings`, and attach them to the implementing agents (`skills/sync`, `mode: add`), not to the process agent.
6. Record the Paperclip version it was tested with (`GET /api/health`, sending the board key outside `local_trusted`), refuse below the pinned minimum, and warn on unknown newer versions.
7. Do not rely on the agent permission flags for isolation.

### `coolhand paperclip heartbeat` (#252)

1. Read `PAPERCLIP_API_URL`, `PAPERCLIP_API_KEY`, `PAPERCLIP_COMPANY_ID`, `PAPERCLIP_AGENT_ID`, `PAPERCLIP_RUN_ID`. Send `X-Paperclip-Run-Id` on every write. Start with `GET /api/health` (with the run JWT) and fail clearly on an unsupported version.
2. Find the run issue with `GET /api/heartbeat-runs/{runId}`. If it is `null` (an on-demand run), do create-only work and skip comments and patches on other issues, or exit with a clear message.
3. **If there is a run issue, always finish by closing it with a comment**, even when there was nothing to do (`status: done`, one-line summary, no secrets). Otherwise Paperclip re-runs the command and the issues pile up. Keep the heartbeat idempotent regardless.
4. Create the lead's issue with `assigneeAgentId`, `parentId: null`, `idempotencyKey: coolhand-optimization:<id>`, the optimization id in the title (or `allowDuplicate: true`), and the marker line in the description, after searching for an existing issue by marker. On a `200`, check `deduplicationReason`: anything other than `idempotency_key` is a title collision, not "already exists". Treat `409` (paused assignee) as a reportable condition.
5. Reconcile by reading `GET /api/issues/{id}`, comments and work products: PR URL seen means `claim-optimization --work-item-url`; `done` after merge means `complete-optimization`; `cancelled` means dismiss. Look up existing issues first by `?q=` marker search (confirming the exact marker line), and use the key only as a guard on create.
6. Limit comments and patches on other issues (stale-assignment nudges) to well under 20 per run.
7. Never print the Coolhand key or the run JWT. Do not log request headers.

## Not verified, and what it would take

- Board-key auth and agent-permission enforcement on an **authenticated** (non-`local_trusted`) deployment.
- Behaviour on Paperclip `2026.1117.0` and the newer channels.
- The PR work-product and comment flow with a real LLM implementing agent.
- A skill containing the final `coolhand-triage` content passing the import scan.
