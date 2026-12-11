# Changelog

All notable changes to `coolhand-cli` will be documented in this file.

## [0.16.0] - 2026-12-11

### Added
- `coolhand get-apprentice-comparison` shows how a Squishling apprentice (an LLM shadowing the
  champion) compares with the champion, judged by what people did with the champion's answers:
  window, calls, agreement rate, a verdict with the apprentice and champion counts, a row per
  example and pagination. Flags: `--workload-id`, `--since`, `--until`, `--category`, `--answer-key`,
  `--page`, `--per`, `--client-id` and `--json`. It needs a private key. (#301)
- `get-experiment` (and `get-experiment-by-key`, `register-experiment`, `update-experiment`, which
  share its output) now prints the evaluation as a statistical guide instead of raw result JSON: the
  window, then each metric (primary first) as a per-arm table of n, value, delta, z, confidence and
  `p_winner`, with a note on whether lower or higher is better. An experiment that has not been
  evaluated says so. Fields the CLI does not know yet still print, and `--json` is unchanged. (#296)
- `get-experiment` prints each arm's live traffic: calls, failures, exposures and their window, and
  cost and latency (count, mean, total, coverage). A figure the server could not compute prints `n/a`,
  and coverage rounds down so a gap is never shown as 100%. (#295)
- `list-experiments --search TEXT` filters experiments by key or name, and `search-logs` takes
  `--experiment-key KEY` and `--experiment-arm ARM` (alone or together) to find an experiment's logs.
  (#295)
- `coolhand paperclip install --bind-key-to-lead` (off by default) also gives the lead agent the
  Coolhand private key, as a Paperclip secret reference, so the `claim-optimization` and
  `close-optimization` commands in its triage issues run against the client you installed. It is
  idempotent, a re-run without the flag removes the binding, `--uninstall` removes it, and a key the
  lead already has of its own is left alone with a warning. `--dry-run` now also lists this binding and
  the write to `~/.coolhand/paperclip.json`. (#282)
- `coolhand claude` and `coolhand monitor` now send each captured call's measured duration as
  `raw_request.duration_ms`, from the start of the request to the end of the response (the end of the
  stream for a streamed response), so the experiment latency signal can be judged for proxied traffic.
  A missing or negative duration is omitted rather than sent as 0. Session and hook captures cover a
  whole conversation or agent turn rather than one request, so they stay without it. (#298)

### Changed
- `list-workloads` and `get-workload` now use the REST workload API instead of the MCP tools. Both
  need a private key. `list-workloads --json` now returns `{ workloads, pagination }`, the same shape
  as `search-workloads`, in place of the MCP body's `total`, `page`, `per_page` and `total_pages`, and
  workload rows carry more fields. `get-workload --json` returns the bare workload. An unknown id
  reports "Workload not found". `update-workload` is unchanged. (#288)
- `close-optimization` says so when a `not_relevant` close with `--repo` or `--repo-auto` only rejects
  the optimization for that repository: it is still proposed for your other repositories, and the
  output explains how to close it for the whole client. `--json` adds a top-level `rejected_for_repo`.
  Output is unchanged when the server dismisses the optimization. (#310)
- `paperclip install --uninstall` no longer guesses that issues reference the agent when Paperclip's
  delete fails; it warns, links to the uninstall docs and leaves the agent terminated (exit 0).
  `paperclip install` also notes on every run that it never attaches a repository to the project, so
  the project may have no workspace for the lead agent. (#289, #303)
- `coolhand-node` is now `^0.21.0`, which the experiment, workload and apprentice commands need.
  (#313)
- Dependency updates: `eslint` 10.16.0, `globals` 17.15.0, `@typescript-eslint/parser` 8.75.0 and
  `mockttp` 4.7.0, and `actions/setup-node` 7.2.0 in CI. (#304, #305, #306, #307, #308)

### Fixed
- The proxy (`coolhand claude` / `coolhand monitor`) now redacts the `xi-api-key` header, which
  ElevenLabs uses, so that key is no longer uploaded to Coolhand in `raw_request.headers`.
- `get-apprentice-comparison` quotes an answer that contains a line break or tab, so model output from
  end users' traffic cannot add or overwrite a line of the report. `get-feedback`, `get-help-article`,
  `search-help-articles`, `list-help-categories`, `get-template`, `get-step-template`,
  `get-optimization`, `triage-optimizations`, `search-workloads`, `list-client-files`,
  `update-client-file`, `clients`, `status`, `whoami` and `login` do the same for server-supplied
  values; multi-line text such as a help article body keeps its line breaks. (#319, #324)
- `download-client-file` refuses a server-chosen filename that starts with `.` (such as `.npmrc` or
  `.bashrc`) unless you pass `--output`, and never writes through a symlink: with `--force` it writes a
  temporary file and renames it over the destination, which is now always mode 0600. (#315, #322)
- A boolean flag given a value (`--dry-run=true`, `--uninstall=yes`) is now an error instead of being
  silently ignored, so `paperclip install --dry-run=true` can no longer run a real install. `--anonymous`
  still accepts a value, and `capture-turn`, `inbox` and the other unattended commands stay silent.
  `paperclip install` also rejects an unknown flag such as `--dryrun`. (#317, #320)
- `paperclip heartbeat` counts only what the Coolhand agent wrote (the body of a triage issue it created
  and its own comments) when deciding that an optimization was already announced, so another person's or
  agent's comment can no longer keep an item out of the week's triage. A triage issue a person created in
  the project has its items listed once more, in a comment from the agent. (#318, #321)
- The `basic-ftp` dependency override is raised to `^6.2.4`, which fixes a denial-of-service advisory
  (GHSA-5pm8-86m8-9m6r) in a transitive dependency of `mockttp`. `pnpm audit --prod` is clean.

### Documentation
- `docs/paperclip.md`: which key the lead agent really uses (a stored login beats the injected
  `COOLHAND_PRIVATE_KEY`, and a key exported in the host's shell startup files can replace the bound
  one) with how to fix each, that a failed agent delete on uninstall leaves the agent terminated, and
  that the project install creates has no workspace. (#289, #303)
- `docs/commands.md`: the optimization lifecycle fields `completion_source`, `completed_at` and
  `dismissed_at` that `search-optimizations` and `get-optimization --json` pass through, now covered by
  tests. (#291)
- `docs/proxy.md`, `docs/hook-capture.md` and `docs/session-capture.md` say which captures carry
  `duration_ms`. (#298)

## [0.15.0] - 2026-12-03

### Added
- Experiments (A/B tests): `coolhand list-experiments`, `get-experiment <id>`,
  `get-experiment-by-key <key>`, `register-experiment` and `update-experiment <id>`. All need a
  private key and take `--client-id`. `register-experiment --arm` is repeatable
  (`key=K,role=champion|challenger[,name=N][,template_id=ID|,template_external_key=K]`) and the
  server's field errors are shown as returned; `update-experiment --status` accepts `concluded` or
  `cancelled`. (#261)
- `coolhand get-realized-savings` shows the savings this client has realized by switching templates
  or models: total, baseline, percent and a per-workload breakdown. It needs a private key and takes
  `--client-id` and `--json`. A 503 is a retryable error, never reported as zero savings. (#243)
- Optimization triage from the command line: `coolhand triage-optimizations`,
  `claim-optimization <id>` and `complete-optimization <id> --note TEXT`, plus a required
  `--reason-code` on `close-optimization` (the positional text is now the optional note).
  `--repo` and `--repo-auto` teach Coolhand which repository an optimization belongs to. Needs the
  server's optimization hand-off API. (#255)
- `coolhand inbox` prints one line, from a local cache, about the optimizations that apply to the
  current repository, for a Claude Code `SessionStart` hook (`--hook-output claude`). It never
  touches the network in the foreground, refreshes the cache in a detached process and stays silent
  on every failure. See `docs/hook-capture.md`. (#258)
- `coolhand paperclip install` sets up a Coolhand agent and a daily routine in a Paperclip company,
  and `coolhand paperclip heartbeat`, which that routine runs, turns optimizations into Paperclip
  issues for your coding agents and reports their progress back. See `docs/paperclip.md`. (#259, #260)
- `coolhand paperclip install --adopt` takes over the one routine and secret that carry the Coolhand
  names but were not created by this command (the secret's value is replaced with the Coolhand
  private key), and marks them as managed. Without it, install refuses them. (#277)
- `coolhand capture-turn --agent cursor` captures Cursor turns. It is unverified: nothing has been
  run in a real Cursor, and the transcript reader follows Cursor's documentation. See the "Cursor
  (unverified)" section of `docs/hook-capture.md`. (#239)

### Changed
- The project now uses pnpm: `pnpm-lock.yaml` replaces `package-lock.json`, and CI, publishing and the
  contributor docs use pnpm. The published package is unchanged and still installs with npm. (#254)
- `close-optimization` now requires `--reason-code`; `close-optimization <id> "<reason>"` fails with
  the list of codes. (#255)
- Dependency updates: `eslint` 10.15.0, `@typescript-eslint/eslint-plugin` and
  `@typescript-eslint/parser` 8.72.2, `eslint-plugin-jest` 29.17.1. (#245, #246, #247)
- `coolhand-node` is now `^0.20.0`, which the experiment and savings commands need. (#243, #261)

- `paperclip heartbeat` and `paperclip install` only trust what Coolhand created. The heartbeat matches
  an optimization's issue only when Coolhand's own agent created it (or, when no agent did, it is in
  the Coolhand project), and sends only `https:` links to Coolhand. Install and uninstall act on the
  routine and secret only when they carry a `Managed-By: coolhand-cli` line, or are the ones an earlier
  install recorded; those are adopted and marked on the next install. An optimization that was
  tracked in an issue another agent created now gets an issue of its own. See `docs/paperclip.md`. (#277)
- Experiment commands check their input more strictly: text output shows a fingerprint's first 12
  characters instead of `REDACTED`, an `--arm` that names both `template_id` and
  `template_external_key` is refused, and stray arguments or unknown flags are rejected with a hint to
  quote values that contain spaces. (#262)

### Removed
- `examples/hook-capture/cursor/hooks.json`. A `hooks.json` hook runs for every Cursor chat and
  would upload unrelated conversations; the example skill declares the hook instead. (#239)

### Fixed
- Login: a callback request with the wrong `state` or `Host` header gets a 400 and the login keeps
  waiting, instead of ending it. A re-login to a different `--base-url` no longer keeps the old
  private key on the stored client. (#275)
- An API key from the environment (`COOLHAND_API_KEY`, `COOLHAND_PRIVATE_KEY`) is sent only to the
  default Coolhand host, never to a stored client's custom `base_url`; that client's own stored key is
  used instead. This covers the last-sync lookup, `log-request`, `wildcard`, pending uploads and the
  help center commands. (#276)
- MCP results flagged `isError: true` now fail the command (non-zero exit, an error instead of
  `ok: true`), so a rejected `--reason-code` is no longer reported as a success. (#281)
- Large `--json` output is no longer cut off at 64 KB when piped (`coolhand ... --json | jq`): the CLI
  waits for stdout and stderr to drain before exiting. (#283)
- `paperclip heartbeat` finds the issue for an optimization when Paperclip cuts the description in
  lists and search (it keeps only 1200 characters), so it no longer opens a duplicate every run. New
  issues carry the marker line first. A 401 on the injected key now says it is the Paperclip secret to
  replace. (#284)
- Security hardening from the release review:
  - The proxy behind `coolhand claude` and `monitor` no longer keeps every request and response body
    in memory for the life of the process.
  - The wrapped command no longer inherits `COOLHAND_PRIVATE_KEY` from your environment; it gets only
    the public ingest key.
  - Captured request headers `x-amz-security-token`, `ocp-apim-subscription-key`, `x-auth-token` and
    `x-access-token` are redacted before upload.
  - Long hex tokens that follow an underscore or a letter (`prefix_<hex>`) are now redacted in error
    messages and in captured sessions.
  - `--repo` and `--repo-auto` drop a `?query` or `#fragment` from the remote before sending it.
  - `--repo-auto` and `inbox` find `git` on `PATH` instead of by bare name, so on Windows a `git.exe`
    inside an untrusted repository is not run by the session-start hook.
  - `coolhand wildcard` redacts secrets from the complaint and thinking text before uploading it.
  - `paperclip heartbeat` ignores `\r`, U+2028 and U+2029 line breaks that could have hidden another
    optimization's marker line in a brief.
  - `sync-skills` skips a `SKILL.md` larger than the 20 MB upload limit before reading it, and the
    Cursor transcript reader no longer takes quadratic time on text with many unclosed
    `<user_query>` tags.

## [0.14.0] - 2026-11-08

### Added
- `coolhand list-step-templates` lists the skills and recurring steps Coolhand detects in captured
  agent sessions, and `coolhand get-step-template <id>` fetches one by its integer id. Both are
  read-only, need a private key and take `--client-id`. `list-step-templates` accepts `--search`,
  `--step-type prompt_step|tool_step`, `--include-metrics` (the server caps the page at 25 and the
  command says so), `--page` and `--per-page`. `get-step-template` includes metrics by default;
  `--no-metrics` skips them. (#203)
- `coolhand fetch-log --include-turn-metrics` adds `turn_metrics`, a per-turn breakdown (token
  counts, tool calls, timings) of a captured agent session. It is `null` for a log that is not a
  captured session. (#203)
- Coolhand CLI prints a short note to stderr addressed to AI agents, asking them to stop and ask the
  user before installing the Coolhand skills plugin. It shows after `npm install` (a new
  `postinstall` script) and once on the first CLI run, recorded by `~/.coolhand/.skill-notice-shown`.
  Set `COOLHAND_NO_NOTICE=1` to silence it; it is also skipped when `CI` is set, in a development
  checkout, for `--version` and `help`, and for the unattended `capture-turn` hook command. stdout
  and `--json` output are unchanged. See `docs/install-notice.md`. (#235)

### Changed
- `coolhand-node` is now `^0.18.0`, which the step template commands need. (#203)
- The QA plugin hooks for Claude Code and VS Code Copilot run an installed `coolhand` that knows
  `capture-turn` and otherwise fall back to `npx -y coolhand-cli`, instead of a hardcoded local build
  path. (#232)
- The README links to the renamed `Coolhand-Labs/skills` repository. (#235)

### Fixed
- `login --write-env` refuses a token containing a line break or NUL byte instead of writing it into
  the `.env` file, where it could have added extra variables.

## [0.13.3] - 2026-11-06

### Added
- `capture-turn --skill` accepts several alternatives joined with `|`, for example
  `--skill 'qa-*|skill-for-qas'`. Each alternative is a prefix ending in `*` or an exact skill name,
  so one hook can cover skills that do not share a name prefix. It works for both `--agent claude`
  and `--agent copilot`. A `*` anywhere but the end of an alternative is part of a literal name, and
  empty alternatives are ignored. Quote the whole value, since the shell expands an unquoted `*` and
  an unquoted `|` starts a pipeline. Installs older than 0.13.3 read the value as one literal skill
  name and send nothing. (#233)

### Changed
- `docs/hook-capture-skills-library.md` covers the Claude Code plugin hook that uses a skill pattern.
  (#227)
- `docs/commands.md`, `docs/hook-capture.md`, `docs/hook-capture-skills-library.md` and
  `examples/hook-capture/README.md` document the `|` form and the release each form shipped in.
  (#233)
- The `prep-release` and `finish-release` maintainer skills credit outside and first-time
  contributors in the changelog and the GitHub release notes. These are repository tooling and are
  not part of the published package. (#226)
- Development dependency updates: `globals` 17.14.0 (#231), `@typescript-eslint/parser` and
  `@typescript-eslint/eslint-plugin` 8.72.1 (#230, #228) and `@types/node` 26.6.6 (#229).

## [0.13.2] - 2026-11-04

### Added
- `capture-turn --agent claude --skill` accepts a pattern ending in `*`, like Copilot: `--skill 'qa-*'`
  or `--skill '*'` lets a hook that runs in every Claude Code session (such as a plugin's
  `hooks/hooks.json`) capture only the sessions where the **user** invoked a matching skill with a
  slash command (`/skill` or `/plugin:skill`). A skill the model loads itself does not count. The
  skill is recorded under its folder name and workload, and a Claude skill's `name:` must equal its
  folder name. The resolved skill is kept in the session's state file, so a long session keeps being
  captured after the invocation leaves the 8 MB transcript window. Existing `--skill NAME` hooks are
  unchanged. (#222)

### Changed
- The skill pattern matcher moved into `src/hooks/adapters/shared.ts` and is shared by the Claude
  and Copilot adapters, and a cheap byte check skips parsing a transcript that never loaded a skill.
  Patterns with `--agent claude` are no longer refused. (#222)
- `docs/commands.md`, `docs/hook-capture.md` and `docs/hook-capture-skills-library.md` describe the
  Claude pattern behavior. (#222)
- The repository carries a throwaway QA plugin marketplace for #213 (`.claude-plugin/` and
  `.github/plugin/` manifests plus `plugins/`). It is a test fixture and is not part of the published
  package. (#222)

### Fixed
- Parsing a Claude Code prompt that starts with `<command-name>` no longer takes quadratic time when
  the text holds many unclosed `<command-name>` tags (for example a pasted transcript). Found in the
  v0.13.2 release red-team.

## [0.13.1] - 2026-11-03

### Added
- `capture-turn --agent copilot --skill` accepts a pattern ending in `*`: `--skill '*'` captures any
  skill and `--skill 'acme-*'` any skill whose declared name starts with `acme-`. The first matching
  skill invoked in a session is recorded under its own name and workload, and chats that invoked no
  matching skill send nothing, so one user-level hook file serves a whole skills library. Patterns
  are refused (logged, nothing sent) with `--agent claude`. New
  [docs/hook-capture-skills-library.md](./docs/hook-capture-skills-library.md) covers Claude Code and
  VS Code / Copilot setup and the Step 0 text to paste at the top of each skill. (#220)

### Changed
- `metadata.skill` on captured turns is capped at 200 characters. (#220)
- The Copilot example skill's Step 0 now writes one generic hook file,
  `~/.copilot/hooks/coolhand-capture.json`, itself (never overwriting an existing one), and its
  consent text names which skills are covered. The example hook files are renamed
  `coolhand-capture-example.json` and take `--skill 'YOUR_SKILL_PATTERN'`; the per-skill hook files
  and the download fallback are removed. The examples are not part of the npm package. (#220)

### Security
- The proxy now redacts the `anthropic-api-key` request header before uploading a captured request.
- `download-client-file` creates new files readable only by their owner (`0600`).

### Fixed
- `logout --client-id` no longer reports removing a client when the id matches a built-in object
  property name (for example `constructor`) rather than a stored client.

## [0.13.0] - 2026-11-03

### Added
- `capture-turn` command: a hook entrypoint an AI agent runs after every turn. It sends the turn,
  together with the conversation since a skill was invoked (prompts, thinking, tool calls and
  results, redacted for secrets and size-capped), to Coolhand as one log per session, authenticated
  with a **public** API key (`--api-key` or `COOLHAND_API_KEY`) so the person running the skill never
  logs in. It always exits 0 and prints nothing; failures go to `~/.coolhand/capture-turns/hook.log`,
  and undeliverable turns are spooled to `~/.coolhand/pending/` and replayed after the next
  successful send. `COOLHAND_CAPTURE_DISABLED=1` turns it off. Supports Claude Code. See
  [docs/hook-capture.md](./docs/hook-capture.md). (#190)
- `capture-turn --agent copilot` captures a skill's turns from VS Code GitHub Copilot (agent mode).
  Copilot skills cannot carry hooks, so the example skill installs its own user-level hook file under
  `~/.copilot/hooks/`. Cursor is not supported yet. (#211)
- `update [--check] [--json]` command, and automatic upgrades of global `npm install -g` installs:
  at most daily, a detached background job installs the newest stable release that is at least 48
  hours old, not deprecated, and not above npm's `latest` tag, pinned and installed with `--before`
  so dependencies get the same bake. Other installs (npx, project-local, pnpm, Volta, Yarn, Bun) only
  get a one-time notice. Opt out with `"auto_update": false` in `config.json` or
  `COOLHAND_NO_AUTO_UPDATE=1`; it is also off in CI, under `--json`, and for `capture-turn`. See
  [docs/auto-update.md](./docs/auto-update.md). (#212)

### Changed
- Upgraded `coolhand-node` from `^0.17.0` to `^0.17.1`, which fixes patching of `http`/`https` under
  native ESM on Node 20.16+ / 22.3+. (#191)
- Bumped dependencies: `mockttp` to 4.6.5 (#198), and dev dependencies `globals` to 17.13.0 (#199)
  and `@typescript-eslint/eslint-plugin` to 8.72.0 (#200). The lockfile refresh in #191 also moves
  the transitive `qs` to 6.17.1, clearing an `npm audit` advisory.
- README and `examples/skill-integration.md` link to `Coolhand-Labs/skills`, the new name of the
  feedback collection skill repository. (#208)

## [0.12.0] - 2026-10-21

### Added
- `search-help-articles`, `get-help-article` and `list-help-categories` commands: read the Coolhand
  help center from the terminal or an AI agent, via `coolhand-node`'s `HelpCenterDocsService`. Reads
  are public, so they work without `coolhand login`; a stored client's key is sent when one is
  selected (it lifts the anonymous 30-requests-per-minute limit) but never to a `--base-url` the key
  was not issued for. See [docs/commands.md](./docs/commands.md#search-help-articles). (#183)
- `search-workloads` command: lists and searches workloads over REST, with optional per-workload
  cost and performance metrics (`--include-metrics`, `--days-back`, `--since`, `--until`).
  `search-templates` and `get-template` take the same metrics window flags (`get-template` includes
  metrics by default; `--no-metrics` omits them). `search-logs` gains `--since`, `--until`,
  `--min-cost`, `--order cost_desc`, `--project-path` and `--source-application`, and shows each
  row's `cost` (`n/a` when the log could not be priced); `fetch-log` prints cost and cost breakdown.
  The new parameters need a backend that supports them; older servers ignore them. See
  [docs/commands.md](./docs/commands.md#search-workloads). (#180)
- `link-feedback` command: links many feedback records to an optimization in one call, with ids from
  arguments or a file, optional `--note`, and `--json` output. Requires a private API key.
  See [docs/commands.md](./docs/commands.md#link-feedback). (#167)
- `list-client-files`, `download-client-file` and `update-client-file` commands: list a client's
  uploaded files, download a file's contents to disk (never overwriting an existing destination
  without `--force`, and reducing the server-provided filename to a single safe path segment), and
  change a file's status between `draft`, `published` and `archived`. They require a client admin's
  private key. See [docs/commands.md](./docs/commands.md#list-client-files). (#177)
- `search-logs --include-total` asks the backend for the exact `total_count`/`total_pages`; older
  backends ignore it. (#159)
- `npm run live-smoke` runs the live smoke test under `zsh -ic` when zsh is installed, so credentials
  exported from a zsh profile are visible from non-interactive shells. The smoke test now prints its
  credential source and, when it skips, says why (config path, which env vars are set, which shell
  ran). (#181)

### Changed
- Upgraded `coolhand-node` from `^0.14.0` to `^0.17.0`. (#182)
- Bumped dependencies: `mockttp` to 4.6.3 (#161), and dev dependencies `eslint` to 10.13.0 (#162, #186),
  `@types/node` to 26.6.2 (#163), `jest` to 30.5.2 (#164), `ts-jest` to 29.4.15 (#187),
  `@typescript-eslint/eslint-plugin` to 8.71.2 (#188) and `eslint-plugin-jest` to 29.17.0 (#189).
- Bumped GitHub Actions: `actions/setup-node` to 7.1.0 (#174), `actions/upload-artifact` to 7.0.2
  (#173) and `actions/download-artifact` to 8.0.2 (#172).
- Clarified the review handshake in `AGENTS.harness.md`. (#168)

### Security
- `sync-skills` no longer follows a symlinked `SKILL.md`, which could upload an arbitrary local
  file (for example a private key) to the client's account.
- Session and proxy secret redaction now also catches `SECRET_KEY`, `auth_key`, `passphrase`,
  `signing_key` and `encryption_key` assignments, credentials embedded in URLs
  (`scheme://user:pass@host`), and npm, GitLab, Hugging Face, Google OAuth and PyPI tokens.
- Terminal-escape stripping of server-supplied text now repeats until stable (so nested sequences
  can't reassemble into a live one) and removes remaining control bytes, including DCS/APC/PM/SOS
  and unterminated OSC introducers.
- The login callback server answers a malformed request target with `400` instead of throwing and
  ending the login, and its response sends `Referrer-Policy: no-referrer` and `Cache-Control:
  no-store`.
- `analyze-claude-sessions`' last-sync request now times out after 10 seconds instead of hanging.
- Cleared `npm audit` advisories in `mockttp`'s transitive tree (`proxy-addr`,
  `@graphql-tools/utils`, `ip-address`) via a lockfile update, and lifted `basic-ftp` (reached only
  through `mockttp`'s unused FTP path) to 6.2.3 with a package override, so the CI audit step passes.

## [0.11.1] - 2026-09-23

### Changed
- Upgraded `coolhand-node` from `^0.13.0` to `^0.14.0`. (#150)
- Renamed the repository's agent instructions file from `CLAUDE.md` to `AGENTS.md` and updated
  every reference to it. (#149)
- Bumped dev dependencies: `eslint` to 10.10.0 (#145), `@typescript-eslint/parser` and
  `@typescript-eslint/eslint-plugin` to 8.70.0 (#146, #147), and `globals` to 17.12.0 (#148).

### Security
- Secret redaction now catches quoted assignments whose quotes are JSON-escaped (for example
  `export DB_PASSWORD=\"…\"` inside a captured tool input), which previously leaked the value.
- The proxy sender and `last-sync` no longer follow HTTP redirects, so the `X-API-Key` header can't
  be forwarded to a redirect target.
- Resolved `npm audit` advisories in transitive dev dependencies (`brace-expansion`,
  `browserslist`, `baseline-browser-mapping`, `qs`) via a lockfile update.

## [0.11.0] - 2026-09-16

### Added
- `search-templates` command: lists and searches the resolved client's LLM request templates via
  coolhand-node's new `Coolhand#searchTemplates`, with `--search`, `--workload-id`, `--status`,
  `--include-deprecated`, `--include-system`, `--page`, `--per-page`, `--client-id` and `--json`.
  The `Unmatched` and `Ignored API Calls` system buckets are hidden unless `--include-system` is
  passed, and an empty default list says so rather than looking like a broken query. A `504` is
  reported as the `log_count` aggregate timing out, with advice to narrow the query, instead of a
  generic server error. Requires a private API key (`coolhand login --scope private`).
  See [docs/commands.md](./docs/commands.md#search-templates).
- `get-template` command: fetches a single template by hashid via `Coolhand#getTemplate`, printing
  every list field plus the full, untruncated `user_prompt_pattern` and `system_prompt_pattern`.
  See [docs/commands.md](./docs/commands.md#get-template).
- `search-referenced-files` and `list-referenced-file-sessions` commands: read which files a
  client's logged requests are associated with, via `coolhand-node`'s new `searchReferencedFiles`
  and `listReferencedFileSessions` methods (`GET /api/v2/llm_references` and
  `GET /api/v2/llm_references/sessions`). `search-referenced-files` lists files aggregated and
  ranked by reference count, with `--file-path-contains`/`--created-at-gteq`/`--created-at-lteq`
  filters; `list-referenced-file-sessions` is the per-file drill-down, taking a required
  `--file-path` (exact match) and returning raw, un-aggregated session rows. Both require a
  private API key and support `--page`, `--per-page`, `--client-id`, and `--json`. See
  [docs/commands.md](./docs/commands.md#referenced-files).
- `sync-skills` command: discovers locally-built Claude skills (`SKILL.md` files) under
  `~/Documents/Claude`, the Cowork local-agent-mode sessions directory, and `~/.claude/skills`
  (or a custom `--root`), content-hashes and dedupes the many near-identical installed copies
  down to one canonical upload per skill, and uploads each as a `document`-type client file via
  the same shared upload core as `upload-client-file`/`map-claude-projects`. Skips re-uploading
  unchanged skills across runs via a local `skills-state.json` (use `--force` to override).
  Supports `--root`, `--source`, `--skill`, `--exclude-skill`, `--force`, `--dry-run`,
  `--client-id`, and `--json`. Requires a private API key, same as `upload-client-file`. See
  [docs/skill-capture.md](./docs/skill-capture.md) and
  [docs/commands.md](./docs/commands.md#sync-skills).

### Changed
- `coolhand-node` bumped to `^0.13.0` (published to npm), which includes the
  `searchReferencedFiles`/`listReferencedFileSessions` methods `search-referenced-files`/
  `list-referenced-file-sessions` depend on. Previously pinned to a specific commit on an
  unmerged branch while that functionality was in review; now that it's shipped, this drops the
  git dependency per `RELEASING.md`'s pre-release check (same pattern as the `coolhand-node`
  unpin under [0.10.0] below, coolhand-node#159).

### Security
- The Coolhand MITM proxy (`coolhand claude`/`coolhand monitor`) now binds to `127.0.0.1` only,
  instead of all network interfaces. Previously, mockttp's `start()` bound the wildcard address
  with no authentication, making the unauthenticated forward proxy reachable from any other host
  on the same network for as long as the wrapped command ran (#119).
- `coolhand map-claude-projects --output PATH` now asks for confirmation before overwriting a
  file that already exists at `PATH`, showing its size and modified time. Previously the report
  was written straight to `PATH` with no check, silently destroying anything already there. Add
  `--force` to skip the prompt and overwrite unconditionally (e.g. for scripted/CI use).
- The Coolhand MITM proxy (`coolhand claude`/`coolhand monitor`) now applies the same `redactSecrets` scrubber that `analyze-claude-sessions` uses to captured request/response bodies before upload. Previously only headers and the URL were sanitized; a captured body echoing a live secret — e.g. a `cat .env`/`printenv` tool result fed back into the next request to `api.anthropic.com` — was uploaded to Coolhand verbatim (#121, medium severity).
- `redactSecrets` (the scrubber applied to session content and MITM-captured traffic before upload) now also catches `Authorization: Basic <base64>` headers — previously only `Bearer` tokens were covered — and Slack (`hooks.slack.com/services/...`) / Discord (`discord.com/api/webhooks/...`) webhook URLs, which are send-capable credentials that don't match the existing `api_key|secret|token|password|...` assignment-keyword patterns (#122).

## [0.10.0] - 2026-08-22

### Added
- `upload-client-file` command: uploads a local file to Coolhand as a client file (via
  coolhand-node's new `Coolhand#uploadClientFile`), with `--name`, `--file-type`,
  `--description`, `--dry-run`, `--client-id`, and `--json`. Requires a private API key
  (`coolhand login --scope private`) — the public key used for LLM capture 401s on
  `client_files`. A conservative 20MB size cap matches coolhand-node's own documented
  `uploadClientFile` guidance. See [docs/commands.md](./docs/commands.md#upload-client-file).
- `map-claude-projects` command: recursively searches the home directory (or `--root`) for every
  folder named `claude`/`Claude`, or `.claude`/`.Claude` (case-insensitive exact match, not a
  substring match), and uploads a single markdown
  report — via the same shared upload core as `upload-client-file` (private key, same as above)
  — listing the full file tree beneath each match with basic metadata (size, extension,
  created/modified times). Uploads **names and metadata only, never file contents**. No
  exclusions are applied to the search or the listing. Supports `--root`, `--output` (write the
  generated report to a local path for inspection, independent of uploading), `--dry-run`,
  `--client-id`, and `--json`. See [docs/commands.md](./docs/commands.md#map-claude-projects).
- `analyze-claude-sessions` now attaches `metadata.project_path` to submitted Claude Code
  sessions (via coolhand-node's new `logRequest` `metadata` option), taken from the transcript's
  own `cwd`. Cowork sessions never get a guessed `project_path`, since Cowork has no real
  on-disk project concept.

### Changed
- `coolhand-node` bumped to `^0.11.0` (published to npm), which includes the `logRequest`
  `metadata` option and `uploadClientFile` this CLI depends on. Previously pinned to a specific
  commit on an unmerged branch while that PR
  ([coolhand-node#159](https://github.com/Coolhand-Labs/coolhand-node/pull/159)) was in review;
  now that it's shipped, this drops the git dependency. Note the backend may not yet have deployed
  `metadata`/`client_files` support, so live uploads and `project_path` may 404 or be silently
  ignored until it does.
- `coolhand wildcard` can now be reached for tasks that would take too long or run indefinitely to
  complete, not just for capabilities that are flatly unavailable — help text and de-loop messages
  updated to name both cases (`--complaint` was already free text, so no flags, exit codes, or
  JSON shapes changed) (#97).

### Security
- Client names and feedback explanations printed to the terminal (`status`, `whoami`, `clients`, `get-feedback`, etc.) are now stripped of ANSI/VT100 escape sequences before printing, closing a terminal-control-sequence injection vector via server-controlled text — e.g. a `client_name` set via the OAuth callback, or a feedback `explanation` writable via `coolhand wildcard` using only a public key (#95).
- The Coolhand MITM proxy (`coolhand claude`/`coolhand monitor`) now also excludes coolhand-node's `DEFAULT_EXCLUDE_API_PATTERNS` (e.g. batch-prediction-job status polling) from capture, matching upstream SDK behavior (#95).
- `coolhand claude`/`coolhand monitor` now validate the MITM proxy's CA key/cert pair (`~/.coolhand/proxy/ca-key.pem`/`ca-cert.pem`) — ownership, file type, and permissions — before trusting them, instead of silently adopting whatever's already on disk. Checks are POSIX-only and go through an `open()`+`fstat()` pattern to close TOCTOU/symlink-following gaps; the cert directory's permissions are now tightened to `0700` on every run, not just on first generation. A previously loosely-permissioned, wrong-owner, or symlinked cert path now fails fast with the new `CERT_FILE_INSECURE` error instead of being silently trusted (#93).
- The MITM proxy now redacts sensitive query-string parameters (`key`, `api_key`, `apikey`, `token`, `access_token`, `secret`, case-insensitive) from captured request URLs before upload. Some LLM APIs — notably Google Gemini's REST API — authenticate via `?key=...` in the query string rather than a header, and those live third-party API keys were previously captured and uploaded to Coolhand in plaintext (#91, high severity).
- The proxy's header-redaction list now includes `cf-aig-authorization` (Cloudflare AI Gateway) alongside `authorization`, `x-goog-api-key`, `openai-api-key`, etc. Traffic proxied through `gateway.ai.cloudflare.com` was being captured with its gateway token uploaded to Coolhand in full and retrievable via `fetch-log` (#92).
- `map-claude-projects` no longer walks a matched `claude`/`.claude` symlink whose target resolves outside the search root. A `claude`-named symlink was recorded as a match with no constraint on where it pointed, so a planted symlink under the (by default, whole-home-directory) search root — from a malicious repo clone or an extracted archive — could point at an arbitrary unrelated directory and have its entire contents (every filename, size, and timestamp) enumerated into the uploaded report. The legitimate dotfile-manager case (chezmoi/Stow/yadm symlinking `~/.claude` to a target still under the search root) is unaffected; only out-of-root targets are now reported as an unresolved symlink instead of walked.
- Windows: `coolhand login`'s `openBrowser()` now spawns `cmd /c start` through the same escaped `cmd.exe /d /s /c` invocation (`resolveWrapSpawn`, extracted to `src/win-spawn.ts`) that `coolhand claude`/`coolhand monitor` already used, with `windowsVerbatimArguments: true`. Previously the auth URL was passed to `cmd.exe` with only Node's default argv quoting, which does not quote an argument containing `&` — every legitimate auth URL (`...&state=...`) already broke on this, and a malicious/compromised `--base-url` (e.g. `https://ok.example.com&calc.exe&`) could inject and run an arbitrary second command (#120).

### Fixed
- `redactSecrets` (the scrubber `analyze-claude-sessions` applies to transcript content before
  it's submitted) now catches secrets in plain JSON —
  `{"api_key": "value"}` — not just unquoted-key assignment syntax (`api_key: value`,
  `api_key=value`). The assignment regex previously required the keyword to be followed
  immediately by `:`/`=`, but a JSON key is followed by its own closing quote first, so an opaque
  secret stored as a normal JSON string value (the single most common real-world shape, and the
  dominant format under `~/.claude`) sailed through unredacted unless it also happened to match one
  of the hardcoded token-shape patterns (`ghp_`, `sk-`, `AKIA`, etc.). Also added a pattern for
  PEM-formatted private key blocks (SSH/RSA/EC/OpenSSH/PGP), which had no coverage at all before —
  no assignment keyword sits next to the base64 body, so the assignment regexes alone never caught
  a `cat ~/.ssh/id_rsa`-style output or an embedded deploy key.
- Pinned the transitive `ip-address` dependency (pulled in by `mockttp` via `socks-proxy-agent`/`socks`) to `^10.4.0` via `overrides`, resolving a high-severity SSRF/trust-boundary-bypass advisory (`ip-address` `<=10.3.0`) flagged by `npm audit --omit=dev --audit-level=high` in CI.
- Pinned the transitive `get-port` dependency (pulled in by `mockttp`) to `^5.1.1` via `overrides`. `mockttp`'s CommonJS build does a top-level `require("get-port")`, but `get-port@6+` is ESM-only, so every invocation — including `coolhand-cli --help` — crashed with `ERR_REQUIRE_ESM` on Node 22 before any command parsing happened (#108).
- `coolhand login --base-url` and the `monitor`/`claude` proxy path (`endpointForBaseUrl`) now enforce the same https-except-loopback rule that `fetch-log`/`search-logs`/`search-feedback`/`get-feedback`/`mcp-call` already got for free from the `coolhand-node` SDK. Previously `login --base-url http://some-non-loopback-host` was accepted and silently stored, and the proxy path performed no scheme validation at all — so `monitor`/`claude` would ship captured prompts, completions, and the public API key over cleartext HTTP to a non-loopback host while every other command correctly refused it (#94).
- `analyze-claude-sessions --exclude-project` now applies to Cowork sessions. Previously it was silently a no-op for them since Cowork sessions have no project folder to compare against; the filter now fails closed and excludes them, mirroring how `--project` already treats them (#95).
- Windows: `resolveWrapSpawn` (used by `coolhand claude`/`coolhand monitor`) now escapes the spawned command token the same way it already escaped each argument, closing a quoting inconsistency that could let an embedded `"` in the command break out of the quoted `cmd.exe` invocation (#95).
- The `prepare` script now runs the full build (`tsc`), not just `sync-version`. `prepare` is the only lifecycle script npm runs when installing this package from a git reference (a git dependency, or `npm install -g github:...`) — previously it only synced the version string, so a git-ref install silently produced a package with no compiled `dist/` at all. Registry installs (`npm install -g coolhand-cli`) were never affected, since `npm publish` already runs the full build on the maintainer's machine before the tarball ships. (Git-ref installs still don't work reliably for an unrelated npm/pacote reason — see [#123](https://github.com/Coolhand-Labs/coolhand-cli/issues/123) — but this was a real, independent bug worth fixing regardless.)

## [0.9.0] - 2026-08-01

### Added
- `fetch-log` and `search-logs` commands: fetch a single LLM request log's input/output content, or search logs with flexible filters, via `GET /api/v2/llm_request_logs/{id}` / `GET /api/v2/llm_request_logs` (coolhand-node's `Coolhand#getLogContent`/`searchLogs`). Requires a private API key (`coolhand login --scope private`). `fetch-log <log-id>` supports `--section`, `--max-chars`, `--search-query`, and `--include-thinking`; `search-logs` supports `--template-id`, `--workload-id`, `--system-prompt-contains`, `--user-prompt-contains`, `--model`, `--source-api`, `--source-api-result`, `--unmatched-only`, `--days-back`, `--include-prompts`, `--sort`, and pagination. `search-logs`' response is `{ logs, pagination }`, matching `search-feedback`'s shape (pagination totals are a conservative lower-bound estimate until the backend exposes exact totals; see [Coolhand-Labs/coolhand-cli#90](https://github.com/Coolhand-Labs/coolhand-cli/issues/90)). See [docs/commands.md](./docs/commands.md#log-access). (#70, coolhand-node#108)

## [0.8.0] - 2026-07-30

### Added
- `search-feedback` and `get-feedback` commands: search/list and fetch feedback records (`GET /api/v2/llm_request_log_feedbacks`, via coolhand-node's new `Coolhand#searchFeedback`/`getFeedback`). Requires a private API key (`coolhand login --scope private`) — the public key used by `wildcard`/`createFeedback` 401s on these read endpoints. `search-feedback` supports `--sentiment`, `--search`, `--creator-id`, `--workload-id`, `--matched`/`--unmatched`, `--since`, `--sort-by`/`--sort-dir`, and pagination; `get-feedback <id>` prints a human-readable summary including `original_output`/`revised_output`/`feedback_partials`, which list results omit. See [docs/commands.md](./docs/commands.md#feedback). (#71)
- `analyze-claude-sessions` gains upload filters: `--since`/`--until` (date, ISO datetime, or `12h`/`7d`/`2w` duration) narrow by modified time, `--project`/`--exclude-project` narrow by project folder name, and `--projects-dir` redirects the scan to a custom directory (and skips Cowork sessions, which have no equivalent override). Filtered sessions are never read from disk, and a filtered run never advances the incremental sync cutoff — see [docs/session-capture.md](./docs/session-capture.md#choosing-what-gets-uploaded).
- `get-optimization` now prints a human-readable summary by default (title, status, type, category, impact, complexity, client/template/workload, created date, analysis, and plan) instead of a raw JSON dump, plus a "Next steps" footer pointing to `close-optimization`/`update-optimization`.
- `get-optimization --full` flag: includes the internal `orchestrator_messages` transcript (and any `thoughtSignature` blobs it contains) on both text and `--json` output. This is omitted by default — including from `--json` output, which previously always returned the complete raw payload — since it can add tens of KB of internal agent-transcript data that isn't decision-relevant for most callers. Pass `--full --json` to get the complete payload as before.

### Fixed
- `login` no longer silently drops a previously-stored `private_key` when a later plain `coolhand login` (public scope only) re-authenticates the same client. `upsertClient` now merges onto the existing stored entry instead of fully replacing it, fixing intermittent 401s on private-scope commands (`update-workload`, `list-workloads`) after re-logging in without `--scope private` (#59).
- `close-optimization` now sends `explanation` (matching what the backend `close_optimization` tool actually requires) instead of `reason` in the underlying API call. The CLI-facing `<reason>` positional argument is unchanged; only the outgoing field name was corrected. Previously this command failed against the real API.
- `get-optimization` now correctly unwraps the `{ optimization: {...} }` response shape returned by the backend. Previously fields (`pr_number`, `pr_url`, `coding_prompt`, etc.) were read from the top level and were silently never populated.

### Changed
- `mcp-call` 401 errors now include a hint to run `coolhand login --scope private` to re-authenticate.
- `status`, `whoami`, and `clients` now also display whether a private key is stored (masked, or `(no private key)`), via a new `masked_private_key` field in JSON output and an extra column in `clients`' plain-text listing.

## [0.7.0] - 2026-07-03

### Added
- `monitor` command: generalizes the in-process MITM proxy wrapping that `claude` already provides to any CLI (e.g. `coolhand monitor -- kimi --resume`), so other tools' outbound LLM traffic can be captured the same way, without a separate daemon process.

## [0.6.0] - 2026-07-02

### Added
- `list-workloads` command: browse and search workloads by name with pagination (`--search`, `--page`, `--per-page`, `--include-archived`, `--include-system`, `--include-templates`). Requires a private API key (`coolhand login --scope private`).
- `get-workload --id <id>` and `update-workload --id <id> [--name VALUE] [--description VALUE]` commands: fetch or rename/re-describe a single workload. Unlike `get-optimization`/`update-optimization`, the ID is passed via `--id` rather than as a positional argument, since `--workload-id` is already an established flag name elsewhere in the CLI for *filtering by* workload — using `--id` here avoids reusing that name for a different meaning. `update-workload` requires at least one of `--name`/`--description`; renaming a system workload (`Unmatched`, `Embedding Requests`, `Ignored API Calls`) is rejected by the API, though updating its description is allowed.
- `--client-id ID` now works as a **global flag** placed before the subcommand (e.g. `coolhand --client-id acme list-workloads`) in addition to the existing per-command position. This also applies to `coolhand claude`.
- `COOLHAND_CLIENT_ID` environment variable: set it to a stored client ID to select that client without passing `--client-id` on every invocation. Priority: `--client-id` flag > `COOLHAND_CLIENT_ID` env > configured default > auto-pick (single client) > interactive prompt.
- When multiple clients are stored and no default is configured, API commands now **prompt interactively** (TTY) or emit a descriptive error listing all clients (non-TTY) instead of failing with NOT_CONFIGURED.
- `claude`, `wildcard`, `mcp-call`, `analyze-claude-sessions`, `list-workloads`, `search-optimizations`, `get-optimization`, `close-optimization`, `update-optimization`, `get-workload`, and `update-workload` now print `Client: <name> (<id>)` to stderr when a stored client is used, so the active account is always visible.
- `wildcard` now saves feedback locally to `~/.coolhand/pending/` when no API key is configured, instead of silently dropping it. Pending feedback is automatically uploaded on the next `coolhand login`. A background flush retry runs after each login; if it fails, a reminder prompt appears on the next interactive command.

### Changed
- `coolhand claude` now starts an in-process HTTPS MITM proxy (powered by `mockttp`) instead of shelling out to the `coolhand-proxy` binary; the `coolhand-proxy` dependency has been removed. A CA certificate is generated on first run and persisted to `~/.coolhand/proxy/ca-cert.pem`; see `docs/proxy.md` for system trust store installation instructions.
- `coolhand claude` now works correctly on Windows: the `claude` binary (a `.cmd` shim) is spawned via `cmd.exe /d /s /c` with explicit argument quoting, preventing metacharacter injection without requiring `shell: true`.
- `mcp-call` now uses the shared client-resolution chain (`resolveClient`) instead of calling `getClient` directly, gaining `COOLHAND_CLIENT_ID` support, interactive client selection on TTY, and the `Client:` label on stderr.
- `analyze-claude-sessions` now surfaces resolution errors when clients are stored but none can be auto-selected (e.g. multiple clients, no default, non-TTY). Previously this was silently treated as "unauthenticated", which produced a confusing no-op. Dry-run without any stored clients still works unauthenticated.
- `analyze-claude-sessions` now aborts the entire run (rather than counting it as a per-session failure) when `logRequest` throws `INVALID_ARGS`. A malformed session envelope would fail identically on every retry, so aborting fast avoids burning through all remaining sessions.
- When `default_client_id` points to a client that no longer exists, a warning is emitted before falling through to auto-pick or the interactive prompt (previously this fell through silently).
- `coolhand login --scope private` no longer errors (`INVALID_CALLBACK`) when the user declines the private key on the consent page. It now succeeds, stores only the public key, and prints a note that MCP access was not granted.
- Login can now succeed with only a private (MCP) key — `api_key` is omitted from the stored config entry when the public key was not granted.
- `coolhand claude` now exits with a clear error if the configured client has no public API key, rather than spawning the proxy silently without a logging key.
- `coolhand claude` (and all other API commands) now prompt interactively when multiple clients are stored and no default is set. In non-TTY environments (CI, scripts) this produces a descriptive error listing available clients instead of a generic NOT_CONFIGURED. Use `--client-id` or `COOLHAND_CLIENT_ID` to select a client non-interactively.
- `status`, `whoami`, and `clients` display `(no public key)` instead of `***` for clients that have only a private key.
- `mcp-call` now treats a tool result shaped `{ error: "..." }` (the convention every backend MCP tool uses for business-logic failures, e.g. "Cannot rename system workloads") as a failure. Previously only a top-level JSON-RPC `error` field was checked, so a rejected tool call (bad workload ID, disallowed rename, etc.) exited 0 and printed the raw `{"error": "..."}` object as if it were a successful result.

### Docs
- README `analyze-claude-sessions` section clarifies exactly what gets uploaded (conversation transcripts from `~/.claude/projects/`) and replaces "scans" with "analyzes"/"capture" for accuracy.

## [0.5.2] - 2026-06-27

### Changed
- `wildcard` feedback submissions are now labeled `coolhand-cli-x.x.x` (the running CLI version) so the source is identifiable in the Coolhand dashboard.

### Docs
- README value prop rewritten and sections restructured for clarity.

## [0.5.1] - 2026-06-25

### Added
- `analyze-claude-sessions` now captures **Claude Cowork** sessions in addition to Claude Code sessions. Scans `~/Library/Application Support/Claude/local-agent-mode-sessions/**/local_*/audit.jsonl` (macOS only); each agent invocation is submitted as a `cowork://session/<uuid>` envelope.
- `capture-state.json` gains a `coworkLastSyncAt` field so the Cowork mtime cutoff is tracked independently from Claude Code — first run imports all historical Cowork sessions from epoch regardless of when Claude Code was last synced.
- `ScanResult` interface now carries an `ok: boolean` field; `coworkLastSyncAt` is only advanced when the Cowork directory was actually read (`ok: true`), preventing a swallowed readdir error from permanently hiding pre-existing sessions.

### Fixed
- `scanCoworkSessions` swallows all directory read errors (not just `ENOENT`) so an unreadable Cowork directory never aborts the Claude Code half of the run.
- `sessionIdOf()` now extracts the session ID from any `<scheme>://session/<id>` URL, enabling both `claudecode://` and `cowork://` sources to share the same dedup state.

## [0.5.0] - 2026-06-24

### Added
- `coolhand claude` command: runs Claude Code behind the Coolhand proxy, routing all outbound traffic through the configured client.
- `analyze-claude-sessions` command: now re-uploads sessions that have been updated since the last sync, in addition to new sessions.

### Changed
- `capture-sessions` renamed to `analyze-claude-sessions`; documentation (README, CLAUDE.md) updated accordingly.

### Breaking
- `coolhand capture-sessions` no longer exists — update any scripts to use `coolhand analyze-claude-sessions`.

### Fixed
- Stray merge-conflict markers removed from README Documentation section.

### Security
- Upgraded `coolhand-node` to 0.8.0, resolving a `js-yaml` audit vulnerability.

## [0.4.0] - 2026-06-03

### Added
- `wildcard` command (agent complaint box; also aliased as `complaint-box` and `report-blocker`): records a free-form "this capability is unavailable" complaint as feedback tagged `creator_type: agent`. Always prints a terminal de-loop message and exits `0` so the agent stops retrying; if the feedback could not be recorded (not logged in, server error) the message says so and a warning is logged so the failure still surfaces. Requires `--complaint` and `--agent-name` (or the `COOLHAND_AGENT_NAME` environment variable); accepts optional `--thinking` and `--log-id`.
- `capture-sessions` command: scans local Claude Code session transcripts and submits them to the Coolhand API as feedback. Tracks already-submitted sessions per client via `~/.coolhand/capture-state.json` to avoid duplicates. Supports `--dry-run` (report counts without sending) and `--json` output. Requires a configured Coolhand client.
- `coolhand-node` is now a runtime dependency, used by `wildcard` to submit feedback.

## [0.3.0] - 2026-05-27

### Added
- `--page` and `--per-page` pagination flags on `search-optimizations`; text output now includes a `Page N of M (X total)` hint.
- `--template-id`, `--workload-id`, `--days-back` filter flags on `search-optimizations`.
- `--sort-by` flag on `search-optimizations` (`impact_desc` | `complexity_asc` | `created_at_desc`).
- `get-optimization` now surfaces `pr_number` and `pr_url` (printed as `PR: #N <url>` when present).
- `get-optimization` renders `coding_prompt` in a separate `--- Coding Prompt ---` block with preserved newlines.

### Fixed
- `get-optimization` was sending `id` instead of `optimization_id` to the MCP server, causing "Invalid params" errors for all calls.

### Changed
- `src/version.ts` is now gitignored and auto-generated from `package.json` at build time; version bumps only require editing `package.json`.
- Test coverage thresholds raised to 70/65/60/70.

## [0.2.0] - 2026-05-25

### Added
- Six optimization commands: `create-optimization`, `get-optimization`, `update-optimization`, `close-optimization`, `add-optimization-comment`, `search-optimizations`.
- `mcp-call` command for direct MCP tool invocation.
- `--scope private` flag on `login` to authenticate against private workspaces.
- Per-command `--help` output for all commands.

### Changed
- npm version badge added to README.

## [0.1.0] - 2026-05-12

### Added
- Initial release.
- `coolhand login` — browser-based OAuth-style flow that delivers a public Coolhand API token to the terminal via a localhost callback (same pattern as `gh auth login` and `gcloud auth login`).
- `coolhand logout` — remove one or all stored clients.
- `coolhand status` — programmatic check (`--json`) and exit code reporting whether a token is configured.
- `coolhand whoami` — human-readable rendering of `status`.
- `coolhand clients` — list configured clients and switch the default with `coolhand clients use <id>`.
- Multi-client support from day one. Tokens are stored in `~/.coolhand/config.json` (mode `0o600`) keyed by `client_id`, with a `default_client_id` pointer.
- Optional `--write-env PATH` flag on `login` to idempotently append/replace `COOLHAND_API_KEY` in a project `.env` file.
- Two bin aliases: `coolhand` (after global install) and `coolhand-cli` (for `npx coolhand-cli` one-shot use).

### Security
- HTTP callback listener binds to `127.0.0.1` only.
- Single-shot server: rejects any subsequent callbacks after the first valid one.
- CSRF protection via 16-byte random `state` parameter, verified with `crypto.timingSafeEqual`.
- Raw API tokens are never written to stdout or stderr. JSON outputs use a masked form (e.g. `e885b463…1148`).
- Config files written atomically (tmp + rename + chmod) with mode `0o600`; parent directory `0o700`.
- Zero runtime dependencies — minimal supply-chain surface for the auth flow.
