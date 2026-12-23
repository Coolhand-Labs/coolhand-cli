# Command Reference

Full flag reference and usage notes for all coolhand-cli commands.

## Global Flags and Client Selection

All commands that make API calls accept `--client-id ID` to choose which stored account to use. The exception is `capture-turn`, which runs unattended inside an agent hook and authenticates with a public API key instead (see [`capture-turn`](#capture-turn)). The flag can appear **before or after** the subcommand name (except `claude`, where it must come before — see the [`claude`](#claude) section below):

```bash
coolhand --client-id acme list-workloads   # global position
coolhand list-workloads --client-id acme   # per-command position
coolhand --client-id acme claude ...       # must be before for claude
```

`COOLHAND_CLIENT_ID=acme coolhand list-workloads` is the environment-variable equivalent and is useful in scripts or CI where passing flags is inconvenient.

**Client selection priority** (highest to lowest):

1. `--client-id ID` flag
2. `COOLHAND_CLIENT_ID` env var
3. Configured default (`coolhand clients use <id>`)
4. Auto-pick when exactly one client is stored
5. Interactive prompt (TTY) or descriptive error listing all clients (non-TTY)

Any command that calls `resolveClient` prints `Client: <name> (<id>)` to stderr when a client is successfully resolved, so you always know which account's data you are looking at. `wildcard`, `analyze-claude-sessions`, `map-claude-projects`, and `upload-client-file` print the label when a client is resolved but proceed without one when **no clients are configured at all** (`wildcard` is designed for logged-out sandbox agents; the other three allow `--dry-run` without credentials, via the shared `resolveClientForDryRun` helper). These commands differ when clients are stored but resolution fails (e.g. no default is set on a non-TTY): `wildcard` saves the complaint locally and warns rather than blocking the agent; the rest surface the error so the misconfiguration is visible.

## Boolean flags take no value

A flag that switches something on (`--json`, `--dry-run`, `--uninstall`, `--all`, `--force`, and so on) is written on its own. `--dry-run=true`, `--dry-run=1` and `--dry-run=false` are rejected with an `INVALID_ARGS` error (exit code 1) instead of being ignored, so a mistyped dry run can never run the real action. To turn a flag off, leave it out. Flags that take a value accept either `--flag VALUE` or `--flag=VALUE`.

Two kinds of command are exempt. `capture-turn --anonymous` accepts `=value` on purpose (`--anonymous=false` turns anonymity off). The commands that run unattended in a hook or background worker (`capture-turn`, `inbox`) never reject their flags: they stay silent and exit 0 whatever they are given.

## Authentication

### login

```bash
coolhand login [--base-url URL] [--scope private] [--write-env PATH] [--client-id ID] [--timeout-ms MS] [--json]
```

Opens your browser to the Coolhand consent page, listens on `127.0.0.1` for the callback, and stores the granted key(s). The **public** `api_key` is used for LLM capture with `coolhand-node`, `coolhand-python`, and the `coolhand-js` widget.

`--scope private` requests the **private (MCP) key** in addition to the public key. The user may grant either or both on the consent page; the CLI stores whichever keys are granted and notes if any were withheld.

`--write-env PATH` writes granted keys to the target `.env` file: `COOLHAND_API_KEY=<token>` and/or `COOLHAND_PRIVATE_KEY=<private_token>` (idempotent — replaces existing values rather than appending duplicates).

`--timeout-ms MS` overrides how long the CLI waits for the browser callback before giving up (default: 300000, i.e. 5 minutes — see [auth-flow.md](./auth-flow.md)).

`--base-url URL` points the CLI at a non-default Coolhand instance and is stored as the client's `base_url` for all later requests. It must use `https://`; `http://` is only accepted for `localhost`/`127.0.0.1`/`::1`, matching the restriction `coolhand-node` enforces on every other API call — a non-loopback `http://` URL is rejected outright rather than silently stored.

See [auth-flow.md](./auth-flow.md) for the full callback sequence, state machine, and error paths.

### logout

```bash
coolhand logout [--client-id ID | --all] [--json]
```

Removes a stored client. `--all` clears every stored client.

### status

```bash
coolhand status [--client-id ID] [--json]
```

Exit code `0` if a token is configured for the default (or requested) client, `1` otherwise.

`--json` emits a machine-readable response useful for integrations:

```json
{
  "configured": true,
  "clients": [
    {"client_id": "acme", "client_name": "Acme Inc",
     "masked_token": "e885b463…1148", "masked_private_key": "ch_priv_a…b6a4",
     "base_url": "https://coolhandlabs.com"}
  ],
  "default_client_id": "acme"
}
```

`masked_token` is `"(no public key)"` when only a private key was granted. Likewise `masked_private_key` is `"(no private key)"` when no private key is stored — run `coolhand login --scope private` to obtain one.

### update

```bash
coolhand update [--check] [--json]
```

Checks the npm registry and upgrades to the newest **stable** release that has been published for at least 48 hours, is not deprecated, and is not above the registry's `latest` tag. For a global `npm install -g` install it runs `npm install -g coolhand-cli@<version>` (plus `--before` for dependencies; see [auto-update.md](./auto-update.md)); for any other install (project-local, `npx`, pnpm/Volta/Yarn/Bun, a source checkout) it prints the command to run instead.

| Flag | Description |
|------|-------------|
| `--check` | Report the version it would install without installing it |
| `--json` | Emit `{"current": "0.12.0", "target": "0.13.0" \| null, "installed": false}`; `installed` is `true` after a successful install |

Exits `0` when up to date or after a successful install or report; `1` with `UPDATE_ERROR` if the registry cannot be reached or the install fails. Unlike the background updater, this command ignores `COOLHAND_NO_AUTO_UPDATE`, `CI`, and `auto_update: false`.

The same logic runs automatically in the background at most once a day; see [auto-update.md](./auto-update.md) for how it works and how to turn it off.

### whoami

```bash
coolhand whoami [--client-id ID]
```

Prints the currently configured client name, ID, masked public token, masked private key (or `(no private key)`), and base URL. It reads stored clients only: it does not show a `COOLHAND_PRIVATE_KEY` from the environment, and with no stored client it reports not logged in even when that key works.

### clients

```bash
coolhand clients [use <id>] [--json]
```

Lists all stored clients. `coolhand clients use <id>` switches the default. Each `coolhand login` adds (or refreshes) one entry, keyed by the server-assigned `client_id`.

The plain-text listing is `<id>  <name>  <masked public key>  <masked private key>  <base_url>` (one client per line, default marked with `*`). The masked private key column is `(no private key)` when none is stored. Scripts parsing this output by column position should account for this column.

## LLM Capture

### claude

```bash
coolhand [--client-id ID] claude [claude args...]
```

Runs the Claude CLI through an in-process HTTPS MITM proxy (powered by `mockttp`), capturing outbound LLM API calls and forwarding them to Coolhand. Any arguments after `claude` are passed straight to the Claude CLI:

```bash
coolhand claude                          # starts Claude with capture on
coolhand claude --resume                 # resume last session, captured
coolhand --client-id acme claude         # capture under the "acme" account
```

On first run a self-signed CA certificate is generated at `~/.coolhand/proxy/ca-cert.pem`; the Claude process trusts it automatically via `SSL_CERT_FILE`, `NODE_EXTRA_CA_CERTS`, and `REQUESTS_CA_BUNDLE`. For other tools or system-wide trust, see [docs/proxy.md](./proxy.md).

| Flag | Description |
|------|-------------|
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var). Must come **before** `claude` — anything after `claude` is forwarded to the Claude CLI verbatim, so `coolhand claude --client-id acme` passes `--client-id acme` to Claude itself (which does not recognize it). |

### monitor

```bash
coolhand [--client-id ID] monitor [--] <command> [args...]
```

Runs an arbitrary CLI through the same in-process HTTPS MITM proxy `claude` uses, capturing outbound LLM API calls and forwarding them to Coolhand. Generalizes `claude`'s proxy wiring to any tool (e.g. `kimi`). A leading `--` is optional and, if present, is stripped before the wrapped command name:

```bash
coolhand monitor -- kimi                    # starts kimi with capture on
coolhand monitor kimi --resume              # the -- is optional
coolhand --client-id acme monitor -- kimi   # capture under the "acme" account
```

On first run a self-signed CA certificate is generated at `~/.coolhand/proxy/ca-cert.pem`; the wrapped process trusts it automatically via `SSL_CERT_FILE`, `NODE_EXTRA_CA_CERTS`, and `REQUESTS_CA_BUNDLE`. See [docs/proxy.md](./proxy.md) for details.

| Flag | Description |
|------|-------------|
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var). Must come **before** `monitor` — anything after it is forwarded to the wrapped command verbatim. |
| `<command> [args...]` | The CLI to run and its arguments, e.g. `kimi --resume`. |

## Workloads

### list-workloads

```bash
coolhand list-workloads [--search TEXT] [--page N] [--per-page N]
                        [--include-archived] [--include-system]
                        [--include-templates] [--client-id ID] [--json]
```

Lists workloads over the REST API with optional filtering and pagination. Requires a **private** key
(`coolhand login --scope private`). It is `search-workloads` without the metrics options; use that command for
cost and performance rollups.

| Flag | Description |
|------|-------------|
| `--search TEXT` | Filter by name substring (case-insensitive) |
| `--page N` | Page number (default: 1) |
| `--per-page N` | Results per page (default: 25, max: 100) |
| `--include-archived` | Include archived workloads |
| `--include-system` | Include system workloads (e.g. Unmatched) |
| `--include-templates` | Expand each workload with its templates and routing regex patterns |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

When `--include-templates` is set, each workload entry includes a `templates` array:

```json
{
  "id": "k8z184s5lox7",
  "name": "Optimization Agent",
  "templates": [
    {
      "id": "mv26m7cge4yj",
      "name": "Optimization Agent (gemini-2.5-pro)",
      "status": "published",
      "user_prompt_pattern": ".*",
      "system_prompt_pattern": "You are an expert..."
    }
  ]
}
```

The `templates` key is absent entirely when `--include-templates` is not passed. Templates are active-only (deprecated and `failure`-status templates are excluded).

Human-readable output is a pagination hint (`Page N of M (X total) — use --page N to navigate`) followed by the result as JSON.

`--json` returns `{ workloads, pagination }` (wire field names) inside the usual `{ ok, result }` envelope, the same shape as `search-workloads`. This differs from the earlier MCP-based output in two ways: the `total`, `page`, `per_page` and `total_pages` fields are gone, replaced by `pagination` (`current_page`, `per_page`, `total_count`, `total_pages`, `has_next_page`, `has_prev_page`), and each workload carries more fields (`external_key`, `reporter`, `archived`, `system`, `merged`, `maturity`, `maturity_override`, `archive_suggested`, `template_count`, `draft_template_count`, `log_count`, `last_activity`).

### search-workloads

```bash
coolhand search-workloads [--search TEXT] [--include-archived] [--include-system] [--include-templates]
                          [--include-metrics] [--days-back N] [--since TS] [--until TS]
                          [--page N] [--per-page N] [--client-id ID] [--json]
```

Lists workloads over the REST API, optionally with a cost and performance `metrics` rollup per
workload (the same numbers the dashboard shows). Requires a **private** key
(`coolhand login --scope private`) and a backend that carries the cost-report API; an older server
ignores the new parameters. `list-workloads` uses the same endpoint without the metrics options.

Without `--include-metrics`, each workload prints as one line: hashid, name, and template/log counts
(with `--include-templates`, each template follows as `id  name (status)`; routing patterns are in
`--json`). With `--include-metrics`, the metrics window, request count, failures, total cost (4 decimals, `n/a` when nothing in the
window could be priced), priced requests, and input/output tokens follow. `--json` returns the SDK result
(`{ workloads, pagination }`, wire field names) unchanged inside the usual `{ ok, result }` envelope.

`--since`/`--until` take an ISO8601 string that is sent as-is — the server validates it, so a malformed
value, a `--since` not before `--until`, or a window over 365 days (only checked with
`--include-metrics`) comes back as a `422` with the server's message. A `+hh:mm` offset needs no
escaping. An explicit `--since` overrides `--days-back`.

| Flag | Description |
|------|-------------|
| `--search TEXT` | Filter by name substring (case-insensitive) |
| `--include-archived` | Include archived workloads |
| `--include-system` | Include system workloads (e.g. Unmatched) |
| `--include-templates` | Add each workload's active templates and routing patterns |
| `--include-metrics` | Add a `metrics` object per workload |
| `--days-back N` | Metrics window: rolling N days ending now (server default 28, max 365) |
| `--since TS` | Metrics window start, ISO8601 (inclusive) |
| `--until TS` | Metrics window end, ISO8601 (exclusive; defaults to now) |
| `--page N` | Page number (default: 1) |
| `--per-page N` | Results per page (default: 25, max: 100) |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

### get-realized-savings

```bash
coolhand get-realized-savings [--client-id ID] [--json]
```

Shows what this client has saved by switching templates or models: what the requests served by the
current templates cost, versus what the same requests would have cost on the deprecated versions they
replaced (deprecations in the last three months). It is the figure the dashboard shows. Requires a
**private** key (`coolhand login --scope private`). There are no filters: the client comes from the
stored key and the comparison window is fixed server-side. The server caches the result for an hour.

Human-readable output prints the total saving and its percentage, the baseline (cost at previous
versions), then one line per workload with a template deprecated in that period: hashid, name, saving,
baseline and active request count. Money prints in USD with 4 decimals. A client with nothing to
compare prints zeros; that is real zero savings, not an error. `--json` returns the SDK result
(`{ total, cost_at_previous_versions, percent, workloads }`, wire field names) unchanged inside the
usual `{ ok, result }` envelope.

A `401` means the stored private key was rejected. A `503` means the comparison could not be computed
right now: the command exits non-zero with a retryable error and never prints zeros, so run it again.

Savings are **not windowed** by `--days-back`, while the workload `metrics` from
`search-workloads --include-metrics --days-back N` are. A workload's `savings` can therefore exceed its
windowed total cost; do not read the two as a ratio over the same period. To build a per-workload view,
join the two `--json` outputs on the workload `id`:

```bash
coolhand search-workloads --include-metrics --days-back 30 --include-archived --include-system --per-page 100 --json
coolhand get-realized-savings --json
```

| Flag | Description |
|------|-------------|
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

### get-workload

```bash
coolhand get-workload --id <id> [--client-id ID] [--json]
```

Fetches a single workload by ID over the REST API. Requires a **private** key (`coolhand login --scope private`).
Archived and system workloads are returned too. The result has no `metrics` or `templates`; use
`search-workloads` for those. An unknown ID, or one that belongs to another client, fails with a
`WORKLOAD_ERROR` ("Workload not found"). `--json` returns the workload row inside the usual `{ ok, result }`
envelope; the earlier MCP-based output returned the MCP tool's own payload, so `result` is now the bare row.

| Flag | Description |
|------|-------------|
| `--id ID` | Workload ID (required) |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

### update-workload

```bash
coolhand update-workload --id <id> [--name VALUE] [--description VALUE]
                          [--client-id ID] [--json]
```

Updates a workload's name and/or description. At least one of `--name` or `--description` is required. If a value starts with a dash (e.g. `-1 fix`), use `--name=VALUE`/`--description=VALUE` instead of the space-separated form, or it will be misread as a flag.

| Flag | Description |
|------|-------------|
| `--id ID` | Workload ID (required) |
| `--name VALUE` | New name (system workloads such as Unmatched, Embedding Requests, and Ignored API Calls cannot be renamed) |
| `--description VALUE` | New description |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

## Templates

An LLM request template is the regex pair Coolhand uses to route incoming logs to a workload. These
two commands are read-only — templates are created, edited and deprecated on the MCP surface, not
here. Both require a **private** key (`coolhand login --scope private`).

### search-templates

```bash
coolhand search-templates [--search TEXT] [--workload-id ID] [--status VALUE] [--include-deprecated]
                          [--include-system] [--include-metrics] [--days-back N] [--since TS] [--until TS]
                          [--page N] [--per-page N] [--client-id ID] [--json]
```

Lists the resolved client's templates, newest first. Search is a filter on the list, not a separate
command — `coolhand search-templates` with no `--search` is the plain list. `--search` is a
case-insensitive **literal** substring match on the template name; `%` and `_` are escaped
server-side, so they match themselves and should not be escaped again. The response is
`{ templates: [...], pagination: {...} }`, matching `search-logs`' shape — the backing REST endpoint
renders `templates` as a bare array and exposes pagination via response headers, which the SDK reads
back into the envelope for you.

Every client has two **system templates**, `Unmatched` and `Ignored API Calls`, created with the
client. They are hidden unless `--include-system` is passed, so a client with no templates of its own
lists as empty rather than as those two rows. `Unmatched` is the bucket to inspect when logs are
being misrouted. Each row carries `system_template: true|false` so the buckets are identifiable
without matching on their names.

`log_count` counts **directly-collected client logs only** — the same records
`coolhand search-logs --template-id <id>` returns. Evals, bakeoff comparisons and synthetic logs are
excluded, so this can be lower than the count the `search_templates` MCP tool reports. These two are
not equivalent surfaces: the MCP tool also hides templates whose workload has been archived, and this
command does not.

Aggregating `log_count` is the expensive part of the response and is bounded by a server-side
10-second statement timeout. If you exceed it the command reports the timeout as itself and tells you
to narrow the query with `--workload-id`, `--search`, or a smaller `--per-page` — it is retryable, not
a failure of the command.

Prompt patterns are **not** in this response; use `get-template` for those.

| Flag | Description |
|------|-------------|
| `--search TEXT` | Case-insensitive literal substring to match in the template name |
| `--workload-id ID` | Filter to a single workload, by workload hashid |
| `--status VALUE` | Filter by status: `draft`, `published`, or `failure` |
| `--include-deprecated` | Include deprecated templates (hidden by default; a deprecated row has a non-null `deprecated_at`) |
| `--include-system` | Include the `Unmatched` and `Ignored API Calls` system buckets (hidden by default) |
| `--include-metrics` | Add a cost and performance `metrics` object per template |
| `--days-back N` | Metrics window: rolling N days ending now (server default 28, max 365; ignored when `--since` is given) |
| `--since TS` | Metrics window start, ISO8601, sent as-is (inclusive); a bad value is a server `422` |
| `--until TS` | Metrics window end, ISO8601, sent as-is (exclusive; defaults to now) |
| `--page N` | Page number (default: 1) |
| `--per-page N` | Results per page (default: 25, max: 100) |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

### get-template

```bash
coolhand get-template <template-id> [--no-metrics] [--days-back N] [--since TS] [--until TS]
                      [--client-id ID] [--json]
```

Fetches a single template by the hashid `search-templates` returns, printing every list field plus
`user_prompt_pattern` and `system_prompt_pattern` — the full, untruncated matching regexes. Patterns
can be long; they are printed in their own labelled blocks rather than trimmed, since a partial regex
is misleading. Use `--json` for machine-readable output.

Unlike the list, this applies no filtering beyond client ownership: deprecated and system templates
are reachable by id with no opt-in flag. A template belonging to another client returns "not found"
rather than a permission error — its existence is not disclosed.

Metrics (window, requests, failures, total cost, priced requests, tokens) are included by default and
printed after the patterns; pass `--no-metrics` to omit them. Because metrics are on by default, a bad
`--since`/`--until` is validated here and comes back as a `422`.

| Flag | Description |
|------|-------------|
| `--no-metrics` | Omit the `metrics` object (sends `includeMetrics: false`) |
| `--days-back N` | Metrics window: rolling N days ending now (server default 28, max 365; ignored when `--since` is given) |
| `--since TS` | Metrics window start, ISO8601, sent as-is (inclusive) |
| `--until TS` | Metrics window end, ISO8601, sent as-is (exclusive; defaults to now) |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

## Step templates

A step template is a skill or other recurring step Coolhand detects in captured agent sessions: a
`prompt_step` matches a user prompt such as a slash command, a `tool_step` matches tool usage. These
two commands are read-only — there is no way to create or edit step templates from the CLI. Both
require a **private** key (`coolhand login --scope private`). Step template ids are integers, unlike
the hashids on templates and logs.

### list-step-templates

```bash
coolhand list-step-templates [--search TEXT] [--step-type prompt_step|tool_step] [--include-metrics]
                             [--page N] [--per-page N] [--client-id ID] [--json]
```

Lists the resolved client's published step templates, newest first. The result is
`{ stepTemplates: [...], pagination: {...} }`, matching `search-templates`' shape. `--include-metrics`
adds a `metrics` object to every row and makes the server cap the page size at 25; the pagination
`per_page` reports the size actually applied, and the command says so when it shrank your
`--per-page`. A query that exceeds the server's statement timeout is reported as a retryable timeout
with a hint to narrow it.

| Flag | Description |
|------|-------------|
| `--search TEXT` | Case-insensitive substring to match in the step template name |
| `--step-type VALUE` | Filter by type: `prompt_step` or `tool_step` |
| `--include-metrics` | Add a `metrics` object per row (off by default; caps the page size at 25) |
| `--page N` | Page number (default: 1) |
| `--per-page N` | Results per page (default: 25, max: 100) |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

### get-step-template

```bash
coolhand get-step-template <step-template-id> [--no-metrics] [--client-id ID] [--json]
```

Fetches one step template by the integer `id` `list-step-templates` returns. A non-integer id is
rejected as `INVALID_ARGS` before any request. Unlike the list, metrics are included by default
(total runs, turn and tool statistics, interactive/automated efficiency cohorts and explanatory
notes); pass `--no-metrics` to skip them. A draft or failed step template, an unknown id, and one
belonging to another client all return "not found".

| Flag | Description |
|------|-------------|
| `--no-metrics` | Omit the `metrics` object (sends `includeMetrics: false`) |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

## Experiments

An experiment is an A/B test Coolhand scores nightly against its `primary_metric`. Its origin says
where it came from: detected in your traffic, a bake-off, set up by an admin, registered over the API,
or run by Squishling on live calls. These commands
list, read, register and end them. All five require a **private** key (`coolhand login --scope
private`); a public key is rejected. Experiment ids are hashids. The experiment service that reports
Squishling's exposures has no CLI command: it belongs inside your app (see coolhand-node's
`coolhand.experiments`).

### list-experiments

```bash
coolhand list-experiments [--status running|concluded|cancelled] [--origin VALUE] [--kind VALUE]
                          [--workload-id ID] [--search TEXT] [--page N] [--per-page N] [--client-id ID] [--json]
```

Lists the resolved client's experiments, newest first, one row each: id, key, status (plus the
verdict once there is one) and name. `--search` keeps the experiments whose key or name contains
the text (case-insensitive) and combines with the other filters. The list has no per-arm traffic;
`get-experiment` does. The `--json` result is
`{ experiments: [...], pagination: {...} }`, the server's body unchanged. In text output, an item
in `experiments` that isn't an experiment object (such as `null`) is listed as JSON under "Other
fields" after the rows instead of stopping the command. A `pagination` that is missing, `null` or not
an object prints `Pagination unknown (the server sent none the CLI can read)` in place of the page
line, and a page field that isn't a number prints as `?`; the rows still print. Every paginated list
command handles `pagination` this way. An unknown filter value, or a stray argument (such as
the rest of an unquoted flag value), is rejected as `INVALID_ARGS` before any request. Text output
says when it masks a value that looks like an API key as `REDACTED` (see
[get-experiment](#get-experiment-and-get-experiment-by-key)).

| Flag | Description |
|------|-------------|
| `--status VALUE` | `running`, `concluded` or `cancelled` |
| `--origin VALUE` | `detected`, `bakeoff`, `api`, `admin` or `squishling` |
| `--kind VALUE` | `model`, `temperature`, `provider`, `mixed`, `prompt`, `custom` or `bakeoff` |
| `--workload-id ID` | Filter to a single workload, by workload hashid |
| `--search TEXT` | Case-insensitive substring to match in the experiment key or name |
| `--page N` | Page number (default: 1) |
| `--per-page N` | Results per page (default: 25, max: 100) |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

### get-experiment and get-experiment-by-key

```bash
coolhand get-experiment <experiment-id> [--client-id ID] [--json]
coolhand get-experiment-by-key <key> [--client-id ID] [--json]
```

Fetches one experiment, by the hashid `list-experiments` returns or by the key it was registered
with. Both print its fields, its arms, its Squishling revisions (one per fingerprint, with its share
of traffic and when it was registered and ended; a fingerprint longer than 12 characters is
shortened, and `--json` has it in full) and its last evaluation as a statistical guide:

- the window of traffic the evaluation scored (`from → to`);
- each metric, the experiment's primary metric first, as a table with one row per arm: `n`, `value`,
  `delta` (vs the champion), `z`, `confidence` (`0.9`, `0.95` or `0.99`: how sure the server is that
  the difference from the champion is real, in either direction, so read it with `delta`),
  `p_winner` (probability the arm is best), then `conversions` for rate metrics
  (`correctness_pass_rate`, `feedback`, `failures`) or `mean` and `stddev` for average ones
  (`correctness_score`, `cost`, `latency`), and `note` (why a difference wasn't tested:
  `needs_participants`, `needs_conversions`, `no_variance`). `-` is null; an empty cell means the
  server didn't send that field (an empty string prints as `""`). `n` is the requests (or feedback
  votes, or correctness evals) scored. Rates are fractions from 0 to 1; `cost` (US dollars) and
  `latency` (milliseconds) are averages per successful request. Lower is better for `cost`,
  `latency` and `failures`, higher for `correctness_pass_rate`, `feedback` and `correctness_score`,
  so a negative `delta` on `cost` is a saving; each table's heading says which (`cost (lower is
  better)`), except for a metric the CLI doesn't know yet.

Before the first evaluation it prints `Not evaluated yet.` (`Not evaluated.` once the experiment is
cancelled). The verdict and recommended arm stay in the summary at the top. Anything the
server returns that the CLI doesn't know yet still prints: an unknown arm or revision field (or a known one
of a type the line can't show) as JSON at the end of its line, an unknown score field as an extra column, an unknown metric as its own table,
unknown `result` and `window` keys under "Other result fields" and unknown experiment fields under
"Other fields" (as JSON). In text output (here and in `list-experiments`), a value holding a line
break, tab or carriage return is printed JSON-quoted so it can't break or overwrite a line, except
the hypothesis, which is prose and keeps its line breaks (it is quoted only if it holds a carriage
return that isn't part of a `\r\n` line break), and a required field the server leaves out of a list
row, arm line or revision line (an id, key, name, status, role, arm type or fingerprint) prints as
`?`, and a missing optional one (a verdict, arm name, template, traffic share or date) is left out.
`--json` prints the server's body unchanged as `result`. An arm with no template is scored on the
logs tagged with it, and the command prints the `declared` value to send on those logs. Under each
arm it prints the arm's `live` traffic so far, counted from its logs the way the next score will
count them: calls and failures, Squishling's exposures (and their first and latest time) when it
reported any, and the count, mean, total and coverage of cost and of latency. `n/a` means no
successful call carried the value, so a gap in what was captured shows there; coverage is the share
of the arm's successful calls that did. A server older than the `live` field leaves it out, and a
`live` that isn't an object with both stats is kept as JSON at the end of the arm's line. `--json`
has the whole `live` object per arm. Quote a
key that contains `#` or `?`. Each command takes one argument: a second one (such as a flag typed after `--`) is rejected
as `INVALID_ARGS`, as it is for `update-experiment`. A key with an empty, `.` or `..` path part
(`a//b`, `exp/`, `a/../b`) can't be looked up by key; use its id. A key no experiment can have
(blank, over 255 characters, leading or trailing whitespace, control or invisible characters) is
rejected as `INVALID_ARGS` without a request. An unknown id or key, and another client's, return
"not found" (by key, a public key stored in the private-key slot can too). Text output masks any
value that looks like an API key (40 or more hex characters) as `REDACTED` and says so; `--json` has
the exact values.

| Flag | Description |
|------|-------------|
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

### register-experiment

```bash
coolhand register-experiment --key KEY --name NAME --evaluate-at TS \
  --arm key=control,role=champion,template_id=TEMPLATE_ID \
  --arm key=short,role=challenger \
  [--hypothesis TEXT] [--kind VALUE] [--primary-metric VALUE] [--started-at TS] [--workload-id ID] \
  [--client-id ID] [--json]
```

Registers an A/B test and prints it in the same view as
[get-experiment](#get-experiment-and-get-experiment-by-key), statistical guide included, with its
note when a value is masked as `REDACTED`. Give one `--arm` per arm: 2 to 10 of them, no two on the
same template, and exactly one with `role=champion` (your current behaviour); the server enforces
these. Each `--arm` is comma-separated `FIELD=VALUE` pairs (values can't contain commas):

| Arm field | Description |
|-----------|-------------|
| `key` | The arm's key, unique within the experiment: up to 100 characters, the same characters as the experiment key (required) |
| `role` | `champion` or `challenger` (required) |
| `name` | Display name, up to 255 characters (default: the arm's key) |
| `template_id` | Score this arm on a template's traffic, by template hashid |
| `template_external_key` | The same, by the template's external key (give this or `template_id`, not both) |

An arm with neither template field is scored on the logs you tag with it: the output shows the
`declared` value to send on each of its logs. Traffic counts from `--started-at` (default: now)
until `--evaluate-at`, when the test concludes. Arms can't be changed later. A taken key, a bad arm
set or too many running tests is reported with the server's field errors. Quote any value that
contains spaces. A stray argument or an unknown (mistyped) flag is rejected as `INVALID_ARGS` rather
than dropped.

| Flag | Description |
|------|-------------|
| `--key KEY` | Your key for the experiment, unique within the client: up to 255 letters, digits and `_.:#/?!-`, starting with a letter or digit but not with `auto-` (required) |
| `--name NAME` | Display name (required) |
| `--evaluate-at TS` | When the test concludes, ISO8601 (required) |
| `--arm SPEC` | One per arm, see above (required, repeatable) |
| `--hypothesis TEXT` | What the test is meant to show (max 2000 characters) |
| `--kind VALUE` | `model`, `temperature`, `provider`, `mixed`, `prompt` or `custom` (default: `custom`) |
| `--primary-metric VALUE` | `correctness_pass_rate` (default), `feedback`, `failures`, `correctness_score`, `cost` or `latency` |
| `--started-at TS` | When traffic starts counting, ISO8601 (default: now) |
| `--workload-id ID` | Workload hashid |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

### update-experiment

```bash
coolhand update-experiment <experiment-id> [--name NAME] [--hypothesis TEXT] [--primary-metric VALUE]
                           [--evaluate-at TS] [--status concluded|cancelled] [--client-id ID] [--json]
```

Changes an experiment and prints it in the same view as
[get-experiment](#get-experiment-and-get-experiment-by-key), statistical guide included; only the
flags given are sent, and at least one is required. `--primary-metric` and `--evaluate-at` apply
only while the test is running (changing either re-scores it). `--status concluded` ends a running
test and scores it one last time over its traffic so far; `--status cancelled` stops it. A test that
hasn't started yet can only be cancelled (the server refuses `concluded` with a `422`). A concluded
or cancelled test can't be reopened. Works on detected tests too. An unknown or mistyped flag is
rejected as `INVALID_ARGS` rather than dropped. The re-scoring runs in the background, so the
statistical guide printed right after a change is still the last evaluation (see `Last evaluated`),
scored before it: after a `--primary-metric` change, the new metric is marked primary, but the
verdict and recommended arm were still chosen on the old one (every metric is scored either way).

| Flag | Description |
|------|-------------|
| `--name NAME` | New display name |
| `--hypothesis TEXT` | New hypothesis (max 2000 characters) |
| `--primary-metric VALUE` | New primary metric (running tests only; re-scores it) |
| `--evaluate-at TS` | New conclusion time, ISO8601 (running tests only; re-scores it) |
| `--status VALUE` | End the test: `concluded` or `cancelled` (a test that hasn't started can only be `cancelled`) |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

## Apprentice comparison

A Squishling "apprentice" is an LLM that shadows a Ruby implementation (the champion), which still answers
every call. This command compares the two using what people did with the champion's answers.

### get-apprentice-comparison

```bash
coolhand get-apprentice-comparison [--workload-id ID] [--since TS] [--until TS] [--category VALUE]
                                   [--answer-key KEY] [--page N] [--per N] [--client-id ID] [--json]
```

Requires a **private** key (`coolhand login --scope private`); a public key is rejected. Text output is a
short summary (window, calls, agreement rate, and the verdict with the apprentice and champion counts),
one row per example on the requested page, and a pagination line. The `--json` result is
`{ summary, examples, pagination }`; `pagination` counts `examples`, not `summary`. A window with no
apprentice calls is a normal result with `calls` of `0` and no examples. The verdict is the server's sign
test and is `insufficient_data` until enough calls were settled by a person's action. An unknown flag, a
stray argument or an unknown `--category` is rejected as `INVALID_ARGS` before any request; a bad
`--workload-id`, `--since` or `--until` comes back from the server as a `422` with its field errors, and a
`504` (the comparison timed out) says to shorten the window or pass `--workload-id`.

| Flag | Description |
|------|-------------|
| `--workload-id ID` | Only calls of one workload, by workload hashid |
| `--since TS` | Start of the window, ISO8601 (default: 30 days before `--until`) |
| `--until TS` | End of the window, ISO8601 (default: now). The window is at most 180 days |
| `--category VALUE` | Only list examples with this outcome (`summary` is unaffected): `both_right`, `apprentice_right`, `champion_right`, `both_wrong`, `weak_negative`, `unresolved_disagreement` or `agreement_unlabelled` |
| `--answer-key KEY` | The answer field to compare (default: the first field ending in `_id`) |
| `--page N` | Page of examples (default: 1) |
| `--per N` | Examples per page (default: 25, max: 100) |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

## Help center

Read the Coolhand help center (the same pages served at `/help` and `/updates`) from the terminal.
These three commands are read-only and need **no login**: with no stored client they call the
public endpoints anonymously, limited to 30 requests per minute per IP (a `429` means wait a
minute). When a client is stored its API key is sent automatically and lifts the limit; a stored
key the server rejects (`401`) is reported as an error and is not retried anonymously. They never
prompt you to log in. Authoring (create, update, archive) is not part of the CLI.

`--base-url URL` reads from another Coolhand server (for example `http://127.0.0.1:3000`; `http` is
only accepted for localhost). The stored key is only sent to the server you logged in to, so with a
different `--base-url` the call is anonymous: neither the stored key nor `COOLHAND_API_KEY` is sent
(a warning says so when a stored key was withheld). `COOLHAND_API_KEY` is only ever sent to the default
server (`https://coolhandlabs.com`), also when the stored client itself has a custom `base_url` and no key.

Which stored client's key is used never involves a prompt: `--client-id` (an unknown id is an
error), then `COOLHAND_CLIENT_ID` and the configured default, then the only stored client. With
several clients and no usable default the call is anonymous.

### search-help-articles

```bash
coolhand search-help-articles [query] [--query TEXT] [--category SLUG] [--page N] [--per-page N]
                              [--base-url URL] [--client-id ID] [--json]
```

Searches published articles by relevance (Postgres full-text search: quoted phrases, `-exclusions`
and `or` work), or lists every article when no query is given. The query can be passed as
positional text or with `--query`, not both. A query that starts with `-` must be attached to
the flag (`--query=-openai`) or quoted with other words (`"anthropic -openai"`), or it is read as
a flag. `--category` limits results to one section; a query plus a
category searches within that section. Each result shows the slug, title, kind, section, answer,
the matching passage when you searched, and the URL. With `--json` the result is
`{ articles: [...], pagination: {...} }`; the endpoint exposes pagination via response headers, which
the SDK reads back into `pagination` for you.

| Flag | Description |
|------|-------------|
| `--query TEXT` | Relevance search (or pass it as positional text); omit to list everything |
| `--category SLUG` | Only articles in this section (see `list-help-categories`) |
| `--page N` | Page number (default: 1) |
| `--per-page N` | Results per page (default: 25, max: 100) |
| `--base-url URL` | Read from another Coolhand server |
| `--client-id ID` | Use a specific stored client (optional; reads work anonymously) |
| `--json` | Emit JSON output |

### get-help-article

```bash
coolhand get-help-article <slug> [--base-url URL] [--client-id ID] [--json]
```

Prints one article's metadata and its full markdown body. An unknown or unpublished slug is
reported as an error (exit code 1). With `--json` the result is the article object, including
`body`, `noindex` and `toc`.

| Flag | Description |
|------|-------------|
| `--base-url URL` | Read from another Coolhand server |
| `--client-id ID` | Use a specific stored client (optional; reads work anonymously) |
| `--json` | Emit JSON output |

### list-help-categories

```bash
coolhand list-help-categories [--base-url URL] [--client-id ID] [--json]
```

Lists the sections articles are filed under, each with its URL prefix (`/help` or `/updates`) and,
where the section restricts tags, its allowed tags. Use a section's slug as `--category` on
`search-help-articles`.

| Flag | Description |
|------|-------------|
| `--base-url URL` | Read from another Coolhand server |
| `--client-id ID` | Use a specific stored client (optional; reads work anonymously) |
| `--json` | Emit JSON output |

## Optimizations

Coolhand stores LLM-generated optimization suggestions as structured records. These commands let you query, update, and act on them from the terminal or from agent workflows.

### search-optimizations

```bash
coolhand search-optimizations [--status V] [--type V] [--category V] [--query V]
                               [--from DATE] [--to DATE] [--days-back N]
                               [--template-id ID] [--workload-id ID]
                               [--sort-by impact_desc|complexity_asc|created_at_desc]
                               [--page N] [--per-page N] [--client-id ID] [--json]
```

| Flag | Description |
|------|-------------|
| `--status V` | Filter by status (e.g. `open`, `closed`) |
| `--type V` | Filter by optimization type |
| `--category V` | Filter by category |
| `--query V` | Free-text search |
| `--from DATE` | Start of date range |
| `--to DATE` | End of date range |
| `--days-back N` | Only show optimizations from the last N days |
| `--template-id ID` | Filter to a specific template |
| `--workload-id ID` | Filter to a specific workload |
| `--sort-by V` | Sort order: `impact_desc`, `complexity_asc`, or `created_at_desc` |
| `--page N` | Page number (default: 1) |
| `--per-page N` | Results per page (default: 20, max: 50) |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

`--json` returns each optimization exactly as the server sends it, so the optional lifecycle fields
below appear on a row when they apply. See [Optimization lifecycle fields](#optimization-lifecycle-fields).

### get-optimization

```bash
coolhand get-optimization <id> [--full] [--client-id ID] [--json]
```

Fetches a single optimization by ID. Default output is a human-readable summary (ID, title,
status, type, category, impact, complexity, client, template, workload, created date, dismissal
reason, analysis, and plan, when present), followed by the assignment (`Assignment: assigned to NAME
N days ago`, marked `[STALE]` after 7 days), PR information (`PR: #N <url>`), a `--- Coding Prompt ---`
block when present, the `--- Agent Instructions ---` brief while the optimization is proposed, and a
"Next steps" footer pointing to `claim-optimization`, `complete-optimization`,
`close-optimization` and `update-optimization`. `--json` carries the same data (`assignment` and
`agent_instructions` are inside `result`) and adds a top-level `guidance` string when the assignment is
stale. See [Triage flow](#triage-flow) for what to do with a stale one.

The backend response also includes an internal `orchestrator_messages` field — the full
tool-call transcript from the agent that produced the optimization, including raw model
`thoughtSignature` blobs. This is large (tens of KB) and not decision-relevant for most
callers, so it is **omitted by default** from both text and `--json` output. Pass `--full` to
include it in either mode.

| Flag | Description |
|------|-------------|
| `--full` | Include the internal `orchestrator_messages` transcript (large; contains raw `thoughtSignature` blobs), on both text and `--json` output |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

#### Optimization lifecycle fields

`search-optimizations --json` and `get-optimization --json` pass these through unchanged (the
text summary of `get-optimization` does not print them). Each is **omitted, never `null`**, when it
does not apply, so check for the key rather than for a null value.

| Field | Present when | Meaning |
|-------|--------------|---------|
| `completion_source` | `status` is `completed` | How it was completed: `detected` (seen in LLM traffic), `fixed_by_client` (an agent or person reported it, or the fix was found already merged in the client's repository), `merged_change_suggestion` (a Coolhand change suggestion was merged) or `manual` |
| `completed_at` | `status` is `completed` | When it was completed, ISO 8601 UTC |
| `dismissed_at` | `status` is `dismissed` | When it was dismissed, ISO 8601 UTC |

### update-optimization

```bash
coolhand update-optimization <id> [--title V] [--analysis V] [--plan V] [--client-id ID] [--json]
```

Updates an existing optimization. Only the flags you provide are changed.

| Flag | Description |
|------|-------------|
| `--title V` | New title |
| `--analysis V` | New analysis text |
| `--plan V` | New plan text |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

### triage-optimizations

```bash
coolhand triage-optimizations [--repo REMOTE | --repo-auto] [--limit N] [--client-id ID] [--json]
```

Lists the optimizations an agent could work on next, most valuable first (high impact, then low complexity),
with each item's assignment. Read-only.

| Flag | Description |
|------|-------------|
| `--repo REMOTE` | Your git remote URL (SSH or HTTPS), sent to the server as `repo` (with any `user:token@` credentials removed). Lists the optimizations mapped to that repo plus the ones not yet matched to any repo (the CLI also sends `include_unmapped`), and leaves out the ones dismissed as not relevant for it |
| `--repo-auto` | Use the current directory's `git remote get-url origin` as `--repo` (fails with a clear error if there is no `origin`). Cannot be combined with `--repo` |
| `--limit N` | How many to list (default: 10, max: 50) |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

Text output prints one line per optimization (`ID  title  (impact, complexity)`), then an indented
`assigned to NAME N days ago` line for assigned ones, marked `[STALE]` when the assignment has gone
unresolved for 7 days or more. When any are stale, the first line is the review guidance below.

With `--repo` or `--repo-auto`, an item the server has not matched to any repo yet ends with
`(not yet matched to a repo)`, and a line at the top says that claiming, completing or dismissing it from
this repo (with `--repo-auto` or `--repo`) teaches Coolhand which repo it belongs to. A server that
predates `include_unmapped` rejects it with a generic error; triage then retries once without it and lists
only the matched items, with a line saying so (and how many were left out, when the server reports `unmapped_count`).

`--json` prints `{ "ok": true, "result": {...}, "stale_ids": [...], "unmapped_ids": [...], "guidance": "..." }`. `result` is the
server's response (`optimizations`, `total_count`, `returned`, `filters_applied`; each optimization has
its `agent_instructions` brief, cut at 4,000 characters with `truncated: true`, and an `assignment` when
assigned). `stale_ids` lists the ids whose assignment is stale (empty when none) and `guidance` always
carries the stale-assignment instructions. With a repo flag each optimization also carries
`repo_match` (`"mapped"` or `"unmapped"`; absent when the server predates it); `unmapped_ids` lists the unmapped ones (empty without a repo flag).
When the server did not accept `include_unmapped`, `"unmapped_supported": false` is added.

### claim-optimization

```bash
coolhand claim-optimization <id> [--work-item-url URL] [--repo REMOTE | --repo-auto] [--client-id ID] [--json]
```

Assigns a proposed optimization to you, so other users and agents can see someone is working on it. The
assignment is metadata only: the optimization stays `proposed`, the call never conflicts (if it was
assigned to someone else you take over, and their work item link is dropped unless you pass a new one),
and claiming again as the same assignee refreshes the timestamp (and keeps the work item link if you
leave `--work-item-url` out). A draft, queued, completed or dismissed optimization cannot be claimed.

| Flag | Description |
|------|-------------|
| `--work-item-url URL` | http(s) URL of the issue or pull request tracking the work |
| `--repo REMOTE` | Your git remote URL (SSH or HTTPS; `user:token@` credentials are removed before it is sent). Lets Coolhand learn which repo this optimization belongs to, so your next triage lists the right ones |
| `--repo-auto` | Use the current directory's `git remote get-url origin` as `--repo` (fails with a clear error if there is no `origin`). Cannot be combined with `--repo` |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output (`{ "ok": true, "result": { "success": true, "optimization": {...} } }`); `"repo"` is added with the remote that was sent when a repo flag was used |

### complete-optimization

```bash
coolhand complete-optimization <id> --note TEXT [--pr-url URL] [--repo REMOTE | --repo-auto] [--client-id ID] [--json]
```

Reports that you implemented a proposed optimization, assigned or not. It becomes `completed` as fixed by
the client, recorded against you. Repeating the call on one already completed this way changes nothing.
Put `Coolhand-Optimization: <id>` (the last line of the `agent_instructions` brief) in the pull request
description so the pull request can be traced back to the optimization.

| Flag | Description |
|------|-------------|
| `--note TEXT` | What was changed and where (required, max 5,000 characters; use `--note=TEXT` if it starts with a dash) |
| `--pr-url URL` | http(s) URL of the pull request with the change; kept as the work item link |
| `--repo REMOTE` | Your git remote URL (SSH or HTTPS; `user:token@` credentials are removed before it is sent). Lets Coolhand learn which repo this optimization belongs to, so your next triage lists the right ones |
| `--repo-auto` | Use the current directory's `git remote get-url origin` as `--repo` (fails with a clear error if there is no `origin`). Cannot be combined with `--repo` |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output; `"repo"` is added with the remote that was sent when a repo flag was used |

### close-optimization

```bash
coolhand close-optimization <id> --reason-code CODE [note] [--repo REMOTE | --repo-auto] [--client-id ID] [--json]
```

Dismisses an optimization for the whole client. `--reason-code` is required: `not_relevant`, `already_done`,
`wrong_analysis`, `insufficient_context`, `too_risky`, `not_now` or `other`. The positional note is optional
free text that explains the dismissal (quote it if it contains spaces); it is what the command took as its
only reason before reason codes existed, so existing `close-optimization <id> "<reason>"` calls now need
`--reason-code` added, and fail with `INVALID_ARGS` without it.

The one exception is `--reason-code not_relevant` with `--repo` or `--repo-auto`: that only rejects the
optimization for that repo. It stays `proposed` for your other repositories, nothing is dismissed, and the
command prints `Rejected for <repo>; still proposed for your other repositories.` followed by how to close
it for the whole client (run `close-optimization` without `--repo`/`--repo-auto`, or with another reason
code). With `--json`, `rejected_for_repo` (the repo the server recorded) is added next to `result`, and
`result.optimization` has no `reason_code`, `dismissed_by` or `dismissed_at`. A server from before this
change dismisses client-wide whatever the repo, and the output is the plain dismissal result.

| Flag | Description |
|------|-------------|
| `--reason-code CODE` | Why it is dismissed (required). With a repo flag, `not_relevant` only rejects the optimization for that repo; every other code dismisses it for the whole client |
| `--repo REMOTE` | Your git remote URL (SSH or HTTPS; `user:token@` credentials are removed before it is sent). Lets Coolhand learn which repo this optimization belongs to, so your next triage lists the right ones. With `--reason-code not_relevant` it rejects the optimization for this repo only |
| `--repo-auto` | Use the current directory's `git remote get-url origin` as `--repo` (fails with a clear error if there is no `origin`). Cannot be combined with `--repo`. Same `not_relevant` effect as `--repo` |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output; `"repo"` is added with the remote that was sent when a repo flag was used, and `"rejected_for_repo"` when the call only rejected it for that repo |

With `--repo` or `--repo-auto` on `claim-optimization`, `complete-optimization` or `close-optimization`, the
decision is also sent as `repo` and `--json` adds `"repo"` with the remote that was sent (credentials
removed); with neither flag nothing is sent and there is no `repo` key. This needs a Coolhand server that
supports repository mapping: an older one fails the call with a generic error, and the CLI says to run it
again without the repo flag.

### Triage flow

These commands use the client's private key (the same stored key or `COOLHAND_PRIVATE_KEY` as the other
optimization commands); there is no separate triage key. A typical agent run:

```bash
coolhand triage-optimizations --repo-auto --json   # pick one; review any stale assignment first
coolhand get-optimization <id>                     # the full brief (agent_instructions)
coolhand claim-optimization <id> --repo-auto --work-item-url <issue-or-pr-url>
# ...implement it, with "Coolhand-Optimization: <id>" in the pull request description...
coolhand complete-optimization <id> --repo-auto --note "<what changed>" --pr-url <pr-url>
# or, to turn it down:
coolhand close-optimization <id> --repo-auto --reason-code not_relevant "<why>"
```

**Review stale assignments first.** An assignment is only a hint that someone said they would work on it,
not proof of work. When one has been unresolved for 7 days or more it is marked `[STALE]` (and listed in
`stale_ids` and `guidance` in `--json` output). Before skipping that optimization or relying on the
assignment, check whether the work is real (an open pull request or work item at its `work_item_url`),
then take it over with `claim-optimization`, finish it with `complete-optimization`, or dismiss it with
`close-optimization --reason-code`, and say what you found in the note or work item URL.

## Feedback

Search and inspect feedback records (the same records `wildcard` and the Coolhand SDKs create). Both commands require a **private** API key (`coolhand login --scope private`) — the public key is write-only for this resource and gets a 401.

### search-feedback

```bash
coolhand search-feedback [--sentiment positive|negative|neutral] [--search TEXT]
                          [--creator-id ID] [--workload-id ID]
                          [--matched] [--unmatched] [--since DATE]
                          [--sort-by created_at|updated_at] [--sort-dir asc|desc]
                          [--page N] [--per-page N] [--client-id ID] [--json]
```

Lists feedback records with optional filtering, sorting, and pagination. List items omit `original_output`/`revised_output` (each can hold up to 1GB) — use `get-feedback` to fetch those for a specific record.

| Flag | Description |
|------|-------------|
| `--sentiment positive\|negative\|neutral` | Filter by sentiment |
| `--search TEXT` | Filter by explanation substring |
| `--creator-id ID` | Filter by `creator_unique_id` |
| `--workload-id ID` | Filter by workload ID |
| `--matched` | Only feedback linked to an LLM request log |
| `--unmatched` | Only feedback not linked to an LLM request log |
| `--since DATE` | Only feedback created at or after DATE |
| `--sort-by created_at\|updated_at` | Sort field (default: `created_at`) |
| `--sort-dir asc\|desc` | Sort direction (default: `desc`) |
| `--page N` | Page number (default: 1) |
| `--per-page N` | Results per page (default: 25, max: 100) |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

Human-readable output includes a pagination hint: `Page N of M (X total) — use --page N to navigate`.

`--matched`/`--unmatched` and the other flags above are the full set the backend currently supports filtering on. Filtering by whether a record has a revision (`revised_output`), or whether it's linked to an optimization, isn't offered here because the API doesn't expose those as filterable — `revised_output` is excluded from the server's search-whitelist entirely (unbounded text, same reason list items omit it), and optimization-linkage isn't a searchable field on this endpoint.

### get-feedback

```bash
coolhand get-feedback <feedback-id> [--client-id ID] [--json]
```

Fetches a single feedback record by ID, including `original_output`, `revised_output`, and `feedback_partials` (omitted from `search-feedback` list items). Default output is a human-readable summary followed by the explanation, original/revised output, and any feedback partials, when present.

| Flag | Description |
|------|-------------|
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

### link-feedback

```bash
coolhand link-feedback <optimization-id> [feedback-id...] [--file PATH|--file=-] [--note TEXT] [--client-id ID] [--json]
```

Links feedback records to an optimization as evidence, using the bulk mode of `POST /api/v2/optimizations/{id}/feedback_links` (requires a private key). Ids come from arguments, from `--file` (whitespace- or comma-separated; `--file=-` reads stdin), or both. Lists over 100 ids are sent in batches of 100 and the counts summed; already-linked ids are counted rather than failing, so a partial run is safe to repeat.

Prints `Linked`, `Already linked`, `Errored`, and any `Not found` ids. Exits non-zero when `Errored` is above zero or the request fails (a 401 says to re-run `coolhand login --scope private`). Unknown ids are reported but do not change the exit code.

| Flag | Description |
|------|-------------|
| `--file PATH` | Read feedback ids from a file; `--file=-` for stdin |
| `--note TEXT` | Note attached to every link created |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON: `{ ok, result: { linked, already_linked, errored, not_found } }` |

## Log Access

### fetch-log

```bash
coolhand fetch-log <log-id> [--section full|beginning|end] [--max-chars N] [--search-query TEXT] [--include-thinking] [--include-turn-metrics] [--client-id ID] [--json]
```

Fetches the input/output content of a single LLM request log. By default returns the full
content of `system_prompt`, `user_prompt`, and `output`. For large logs, use `--section` and
`--max-chars` to retrieve only the part you need, or `--search-query` to find matching snippets
without loading the full log (returns up to 5 snippets per field with surrounding context;
cannot be combined with `--section`/`--max-chars`). When partial retrieval is used, the response
includes `truncated: true` and `total_chars` per field. The result also carries `cost` (USD, `null`
when the log could not be priced) and `cost_breakdown`; both print ahead of the JSON body.

`--include-turn-metrics` adds `turn_metrics`: one entry per user message of a captured agent session
(`index`, `human`, `started_at`, `ended_at`, `assistant_requests`, `tool_calls` and the four token
counts, each `null` when unrecorded), summarised ahead of the JSON body. It is `null` for a log that
is not a captured agent session, and the key is absent from the result unless the flag is passed.

| Flag | Description |
|------|-------------|
| `--section VALUE` | Which part of each content field to return: `full` (default), `beginning`, or `end` |
| `--max-chars N` | Maximum characters to return per content field |
| `--search-query TEXT` | Search within the log content instead of returning raw content |
| `--include-thinking` | Include thinking/reasoning response content |
| `--include-turn-metrics` | Include `turn_metrics`, the per-turn breakdown of a captured agent session |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

### search-logs

```bash
coolhand search-logs [--template-id ID] [--workload-id ID] [--system-prompt-contains TEXT] [--user-prompt-contains TEXT] [--model VALUE] [--source-api VALUE] [--source-api-result VALUE] [--unmatched-only] [--source-application VALUE] [--project-path PATH] [--experiment-key KEY] [--experiment-arm ARM] [--days-back N] [--since TS] [--until TS] [--min-cost USD] [--order cost_desc] [--include-prompts] [--include-total] [--sort VALUE] [--page N] [--per-page N] [--client-id ID] [--json]
```

Searches LLM request logs for the resolved client with flexible filters — useful for
investigating whether a template regex is matching the right logs or casting too wide a net.
`system_prompt_contains`/`user_prompt_contains` are case-insensitive substring matches. Prompt
content is omitted from results unless `--include-prompts` is passed. The response is
`{ logs: [...], pagination: {...} }`, matching `search-feedback`'s shape — the backing REST
endpoint renders `logs` as a bare array on the wire and exposes pagination via response headers
instead of a body envelope, but the SDK reads those headers and assembles the same shape for you.
`pagination.total_count`/`total_pages` are a conservative lower-bound estimate by default (cheap to
compute); pass `--include-total` to ask the backend for the exact count instead, at the cost of a
`COUNT(*)` — leave it off for high-frequency polling. Older backends that predate the
`include_total` param ignore it and keep returning the estimate.
Each row carries `cost` (USD, `null` when the log could not be priced); the human output lists it per
log as `cost $0.0123` or `cost n/a`. `--min-cost` excludes unpriced logs, and `--min-cost 0` is sent
as-is. `--since`/`--until` are ISO8601 strings sent unparsed — the server validates them and a `422`
comes back with its message. `--order cost_desc` sorts highest cost first and replaces `--sort`;
other values are not rejected locally, the server's `422` surfaces instead.

| Flag | Description |
|------|-------------|
| `--template-id ID` | Filter by template hashid |
| `--workload-id ID` | Filter by workload hashid (matches all templates in that workload) |
| `--system-prompt-contains TEXT` | Case-insensitive substring to match in the system prompt |
| `--user-prompt-contains TEXT` | Case-insensitive substring to match in the user prompt |
| `--model VALUE` | Filter by model name (e.g. `gpt-4o`, `claude-3-5-sonnet`) |
| `--source-api VALUE` | Filter by source API (e.g. `openai`, `anthropic`, `vertex`) |
| `--source-api-result VALUE` | Filter by result status: `success`, `failed`, `operational`, `unmatched` |
| `--unmatched-only` | Only return logs with no assigned template |
| `--source-application VALUE` | Filter by exact `source_application` |
| `--project-path PATH` | Filter by exact `metadata.project_path` |
| `--experiment-key KEY` | Only logs tagged into this experiment (`metadata.coolhand_declared.experiment_key`) |
| `--experiment-arm ARM` | Only logs tagged into this experiment arm (`metadata.coolhand_declared.arm`); without `--experiment-key`, that arm in every experiment |
| `--days-back N` | Limit to logs created in the last N days (unrestricted if omitted; ignored with `--since`/`--until`) |
| `--since TS` | Only logs created at or after this ISO8601 timestamp (replaces `--days-back`) |
| `--until TS` | Only logs created before this ISO8601 timestamp (exclusive; must be after `--since`) |
| `--min-cost USD` | Only logs whose cost is at least this many USD (non-negative decimal; `0` is valid) |
| `--order VALUE` | `cost_desc` sorts by cost, highest first (replaces `--sort`) |
| `--include-prompts` | Include `system_prompt` and `user_prompt` in results (may be large) |
| `--include-total` | Ask the backend to compute the exact `total_count`/`total_pages` instead of the cheaper lower-bound estimate (costs a `COUNT(*)`; off by default) |
| `--sort VALUE` | Sort expression, e.g. `created_at desc` (default: newest first) |
| `--page N` | Page number (default: 1) |
| `--per-page N` | Results per page (default: 25, max: 100) |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

## Referenced Files

Search which files a client's logged requests are associated with — the same data as the "Referenced Files" dashboard page. Both commands are read-only and require a **private** API key (`coolhand login --scope private`) — the public key is write-only for this resource and gets a 401. Both are bounded to the last 90 days server-side; a file referenced only outside that window will not appear.

### search-referenced-files

```bash
coolhand search-referenced-files [--file-path-contains TEXT] [--created-at-gteq DATE] [--created-at-lteq DATE] [--page N] [--per-page N] [--client-id ID] [--json]
```

Lists the client's referenced files, aggregated to one row per distinct `file_path` and ranked by `reference_count` descending. `reference_count`/`last_referenced_at` are computed aggregates, not stored columns — there is no `id` field on this shape and no `--id` filter; an unrecognized filter is a `422` from the server, not silently ignored.

| Flag | Description |
|------|-------------|
| `--file-path-contains TEXT` | Case-insensitive substring match against `file_path` |
| `--created-at-gteq DATE` | Lower bound (inclusive) on `created_at`, ISO-8601 |
| `--created-at-lteq DATE` | Upper bound (inclusive) on `created_at`, ISO-8601 |
| `--page N` | Page number (default: 1) |
| `--per-page N` | Results per page (default: 25, max: 100) |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

Human-readable output includes a pagination hint: `Page N of M (X total) — use --page N to navigate`.

A `504` means the aggregate exceeded the backend's statement timeout — this is retryable, not a bug; narrow `--file-path-contains` or lower `--per-page` and try again.

### list-referenced-file-sessions

```bash
coolhand list-referenced-file-sessions --file-path PATH [--page N] [--per-page N] [--client-id ID] [--json]
```

The per-file drill-down `search-referenced-files` intentionally omits: raw, un-aggregated rows for one **exact** `file_path` (not a substring match), newest first. There is no `get-referenced-file <file-path>`-shaped command — file paths contain slashes and aren't safe as a CLI positional/URL segment, so this is a filtered list rather than a single-resource lookup. An unmatched `--file-path` is a real empty result (`sessions: []`), not an error.

| Flag | Description |
|------|-------------|
| `--file-path PATH` | Exact `file_path` to look up. **Required** — checked by the CLI before any request is made |
| `--page N` | Page number (default: 1) |
| `--per-page N` | Results per page (default: 25, max: 100) |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

Each session row's `llm_request_log_id` is a hashid — pass it to `fetch-log` to inspect that session directly.

This command can `504` too: there's no `GROUP BY` aggregate here, but a `file_path` referenced by very many sessions makes the pagination `COUNT(*)` just as expensive. It's retryable the same way — lower `--per-page` and try again. Note that this command has no `--file-path-contains` flag to narrow with, and unrecognized flags are ignored rather than rejected, so passing one here does nothing.

## Session Analysis

### analyze-claude-sessions

```bash
coolhand analyze-claude-sessions [--dry-run] [--client-id ID] [--json] [filter options]
```

Submits historical Claude Code sessions to Coolhand for pattern and cost analysis. Use `--dry-run` to preview what would be sent without submitting anything.

| Flag | Description |
|------|-------------|
| `--dry-run` | Scan and report without submitting anything |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |
| `--since WHEN` | Only sessions modified at or after WHEN |
| `--until WHEN` | Only sessions modified at or before WHEN (a plain date means its whole day) |
| `--projects-dir PATH` | Scan PATH instead of `~/.claude/projects`; also skips Cowork sessions, which have no equivalent override |
| `--project NAME` | Only sessions from project folders matching NAME (repeatable; comma-separable) |
| `--exclude-project NAME` | Skip sessions from project folders matching NAME (repeatable; comma-separable) |

`WHEN` accepts `YYYY-MM-DD`, a full ISO datetime, or a duration shorthand relative to now: `12h`, `7d`, `2w`. Project names match as substrings, case-insensitively, against the encoded folder names under `~/.claude/projects` (so `--project coolhand-cli` matches the folder for any checkout of that repo). Sessions rejected by a filter are never read from disk, and a filtered run never advances the incremental sync cutoff — see [session-capture.md](./session-capture.md#choosing-what-gets-uploaded).

See [session-capture.md](./session-capture.md) for scan logic, duplicate-avoidance details, and envelope format.

### map-claude-projects

```bash
coolhand map-claude-projects [--root PATH] [--output PATH] [--force] [--dry-run] [--client-id ID] [--json]
```

Recursively searches the home directory (or `--root`) for every folder named `claude`/`Claude`,
or the dotfile convention `.claude`/`.Claude` (case-insensitive, exact name match after stripping
one leading dot — not a substring match, so `claude-code` or `my-claude-notes` don't count), and
uploads a single markdown report listing the full file tree beneath each match, as a client file.
A **symlinked** `claude`/`.claude` directory still counts as a match — dotfile managers (chezmoi,
GNU Stow, yadm, etc.) commonly manage `~/.claude` this way. Its contents are only walked if the
symlink's target resolves to somewhere under the search root; a symlink pointing outside the
root (e.g. planted by a malicious repo clone or extracted archive) is reported as a match but
**not followed** — the report notes it as an unresolved symlink instead of enumerating an
unrelated location's files.
The report contains **names and metadata only** — file size, extension, created time, and
last-modified time — never file contents. A match found nested inside another match is not
treated as a second, separate match; its contents are already covered by the outer match's tree.

| Flag | Description |
|------|-------------|
| `--root PATH` | Search PATH instead of the home directory |
| `--output PATH` | Also write the generated markdown report to PATH, for local inspection (combine with `--dry-run` to inspect without uploading) |
| `--force` | Skip the confirmation prompt when `--output` already points at an existing file |
| `--dry-run` | Build the report and report its size without uploading |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

The search and the tree listing apply no exclusions — every file and directory under a matched
folder is listed, including `.git/`, `node_modules/`, hidden files, and anything else. Symlinked
directories are never followed (avoids link loops and escaping the search root), but symlinked
files are still listed (with the target's size/dates, wherever the target actually is on disk —
not just inside the matched folder), just not recursed into. This can be a large, slow scan on a
typical development machine, since it walks the entire home directory looking for matches; use
`--root` to scope it down if you already know where to look. The generated report is capped at
coolhand-node's documented 20MB `uploadClientFile` limit — if the tree is larger than that, the
command fails with a clear error rather than silently truncating the report.

If `--output` names a path that already has a file on it, the command asks for confirmation
before overwriting it (showing the existing file's size and modified time) and exits without
writing or scanning anything if declined. In a non-interactive session (no TTY — CI, agents) the
prompt cannot be answered and the command aborts by default; pass `--force` to skip the check and
overwrite unconditionally.

The report's `##` headings and the intro line are full absolute paths (as is the `root` field
sent in the upload's `metadata`), which typically embed your OS username since the default
search root is the home directory — same disclosure as `metadata.project_path` on
`analyze-claude-sessions` (see [session-capture.md](./session-capture.md)).

Requires a **private** API key (`coolhand login --scope private`) — the public key used for LLM
capture (`monitor`/`claude`/`analyze-claude-sessions`) 401s on `client_files`.

`--dry-run`'s output (`matchedPaths`, `sizeBytes`) only ever reports the top-level matched
folders and the aggregate report size — it does not print the walked file tree itself. To inspect
the actual generated report (e.g. to confirm a specific subfolder's contents were captured),
combine `--dry-run --output PATH`: the report is still built and written to `PATH`, but nothing is
uploaded.

### upload-client-file

```bash
coolhand upload-client-file <file-path> [--name NAME] [--file-type TYPE] [--description TEXT] [--dry-run] [--client-id ID] [--json]
```

Uploads a local file to Coolhand as a client file (`Coolhand#uploadClientFile`). General-purpose
utility — `map-claude-projects` builds on the same shared upload core.

| Flag | Description |
|------|-------------|
| `--name NAME` | Display name for the client file (defaults to the filename) |
| `--file-type TYPE` | One of `slide_deck`, `report`, `document`; if omitted, the CLI sends no `file_type` at all and the server decides (coolhand-node's own SDK docs say `document`) |
| `--description TEXT` | Optional description |
| `--dry-run` | Validate and size the file without uploading |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

The file must be 20MB or smaller — matching both coolhand-node's own documented `uploadClientFile`
guidance ("File contents, up to 20MB") and the live API docs' own stated limit for this endpoint
("Files are currently proxied through the API and capped at 20MB; larger uploads are not yet
supported"). Uploads always land as `status: draft` client files — see
[coolhand-node's client-file-upload docs](https://github.com/Coolhand-Labs/coolhand-node/blob/v0.11.0/docs/client-file-upload.md) for details.

Requires a **private** API key (`coolhand login --scope private`) — the public key used for LLM
capture (`monitor`/`claude`/`analyze-claude-sessions`) 401s on `client_files`.

### list-client-files

```bash
coolhand list-client-files [--status VALUE] [--file-type TYPE] [--page N] [--per-page N] [--client-id ID] [--json]
```

Lists the resolved client's files of every status (`draft`, `published`, `archived`), newest first,
via `Coolhand#listClientFiles`. Human output is a page summary followed by one
`<id>  <status>  <file_type>  <name>` line per file; `--json` emits
`{ ok: true, result: { files: [...], pagination: {...} } }` (the REST endpoint renders a bare array
and sends pagination in response headers, which the SDK reads back into `pagination`), or
`{ ok: false, error, message }` on failure. The `id` is the hashid that `download-client-file` and
`update-client-file` take.

| Flag | Description |
|------|-------------|
| `--status VALUE` | Filter by status: `draft`, `published`, or `archived` |
| `--file-type TYPE` | Filter by type: `slide_deck`, `report`, or `document` |
| `--page N` | Page number (default: 1) |
| `--per-page N` | Results per page (default: 25, max: 100) |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

### download-client-file

```bash
coolhand download-client-file <file-id> [--output PATH] [--force] [--client-id ID] [--json]
```

Downloads a file's raw bytes, whatever its status (`Coolhand#downloadClientFile`), writes them to
disk and reports the path and size. Without `--output` the file is written to the server-provided
filename in the current directory; if `--output` is an existing directory the server-provided
filename is kept inside it. The server-provided filename is reduced to a single safe path segment
(directory components and control characters are dropped), so a hostile filename cannot write
outside the target directory. A server-provided filename that starts with `.` (such as `.npmrc` or
`.bashrc`) is **refused** (`UNSAFE_FILENAME`) because it could plant or replace a dotfile; pass
`--output` with the path you want to save it under. An existing destination is **never overwritten**
unless `--force` is passed (`OUTPUT_EXISTS`), and the command never writes through a symlink: without
`--force` an existing symlink counts as existing, and with `--force` the bytes are written to a
temporary file in the destination directory which is renamed over the path, so a symlink there is
replaced rather than followed (the file it pointed to is left untouched). The file is always created
with mode `0600`.

| Flag | Description |
|------|-------------|
| `--output PATH` | Where to write the file (reported as an absolute path); an existing directory keeps the server-provided filename, which must not start with `.` |
| `--force` | Overwrite the destination if it already exists (a symlink at the destination is replaced, not followed) |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output: `{ ok, result: { id, path, sizeBytes, contentType } }` |

### update-client-file

```bash
coolhand update-client-file <file-id> --status <draft|published|archived> [--client-id ID] [--json]
```

Changes a file's status (`Coolhand#updateClientFileStatus`). Any status can be set from any other;
setting the current status again succeeds as a no-op. Prints the updated file's name and new status;
`--json` emits `{ ok: true, result: <full file record> }` (or `{ ok: false, error, message }` on failure).

| Flag | Description |
|------|-------------|
| `--status VALUE` | New status: `draft`, `published`, or `archived` (required) |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

**Auth for these three commands.** They require the **per-user private key of a client admin** of
the client — exactly what `coolhand login --scope private` stores when a client admin signs in. The
client-level key, the public key, OAuth tokens and the keys of non-admin members are refused: a `401`
is reported as "the stored private key was rejected", a `403` as "needs a client admin's per-user
private key". An unknown id, or one belonging to another client, is reported as not found.

### sync-skills

```bash
coolhand sync-skills [--root PATH] [--source NAME] [--skill NAME] [--exclude-skill NAME] [--force] [--dry-run] [--client-id ID] [--json]
```

Discovers Claude "skills" (`SKILL.md` files) built locally and uploads each one to Coolhand as a
client file, so a client's skill-building activity becomes citable evidence — the same motivating
use case as `map-claude-projects`, but per-skill rather than a single directory-tree report.

By default it scans three roots, each tagged with a `sourceKind`:

| sourceKind | Path | What it is |
|------------|------|------------|
| `authored` | `~/Documents/Claude` | User-facing, often iCloud-synced "source of truth" skill files |
| `installed` | `~/Library/Application Support/Claude/local-agent-mode-sessions` | Cowork's installed runtime copies — one full set per local-agent-mode session, so this is the noisiest source |
| `claude-code` | `~/.claude/skills` | Claude Code's own skills directory |

A given skill routinely has many byte-identical copies across these locations (especially
`installed`, which gets a fresh copy per session). Every discovered file is content-hashed
(SHA-256); files are grouped by `(skillName, contentHash)` — not name alone, so a genuinely edited
authored copy is never silently squashed by a stale installed duplicate of the same name — and one
canonical file per group is chosen to upload: prefer `authored` over `claude-code` over `installed`
over `custom` (from `--root`), then the newest modification time. The skill name and description
come from the file's YAML frontmatter (`name:`/`description:`), falling back to the parent
directory's name when frontmatter is absent.

| Flag | Description |
|------|-------------|
| `--root PATH` | Search only PATH (recursively) instead of the 3 default roots; matches are tagged `sourceKind: custom` |
| `--source NAME` | Restrict the default scan to one or more of `authored`, `installed`, `claude-code` (repeatable, comma-separable) |
| `--skill NAME` | Only upload skills whose name matches NAME, substring/case-insensitive (repeatable, comma-separable) |
| `--exclude-skill NAME` | Skip skills whose name matches NAME (repeatable, comma-separable) |
| `--force` | Re-upload every matched skill, bypassing the unchanged-content skip below — **not** the same meaning as `map-claude-projects`' `--force`, which skips an overwrite-confirmation prompt |
| `--dry-run` | Scan, hash, and dedupe, reporting counts (found / duplicates skipped / would-upload / unchanged) without uploading or touching local state |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

Re-running the command does not re-upload a skill whose content hasn't changed since the last
successful upload for that client — a local `skills-state.json` (next to `config.json`, under
`~/.coolhand` or `COOLHAND_CONFIG_DIR`) records each uploaded skill's content hash per client.
A skill whose authored content genuinely changed is detected and re-uploaded automatically; use
`--force` to re-upload regardless. There is currently no server-side way to check whether a given
skill was already uploaded (the `client_files` API has no list/search endpoint), so this local
state file is the only source of truth for what's already been sent — deleting it (or running from
a different machine) means the next run re-uploads everything.

Each upload is a `document`-type client file whose `metadata` carries `source: 'sync-skills'`,
`skillName`, `sourceKind`, `sourcePath`, `contentHash`, `duplicateCount`, and `root` — the same
kind of self-describing metadata `map-claude-projects` attaches to its own uploads. Like every
other client-file upload, this lands as `status: draft`; a human still needs to review and publish
it before it appears on the client's dashboard.

Requires a **private** API key (`coolhand login --scope private`) — the public key used for LLM
capture (`monitor`/`claude`/`analyze-claude-sessions`) 401s on `client_files`.

## Paperclip

### paperclip install

```bash
coolhand paperclip install --lead-agent AGENT [--paperclip-url URL] [--company ID|NAME] [--project ID|NAME] [--daily-cap N] [--webhook] [--bind-key-to-lead] [--skill NAME] [--dry-run] [--uninstall] [--adopt] [--allow-untested-version] [--client-id ID] [--json]
```

Adds Coolhand to a Paperclip company as a non-LLM process agent with a secret holding the client's private key, a skill import, and a daily routine. Idempotent: a second run creates nothing twice. The routine and secret are marked `Managed-By: coolhand-cli`; install refuses to reuse, and `--uninstall` leaves alone, a same-named routine or secret without the mark (installs made before the mark existed are recognised by their saved ids and adopted). A non-`local_trusted` Paperclip needs a board key in `COOLHAND_PAPERCLIP_BOARD_KEY`. Full details, what gets created and known limits: [paperclip.md](./paperclip.md).

| Flag | Description |
|---|---|
| `--lead-agent AGENT` | Agent (id or name) that implements optimizations; it gets the imported skills and the Coolhand agent reports to it. Required to install. |
| `--paperclip-url URL` | Paperclip server (default `http://127.0.0.1:3100`, or the URL of the last install). `http` only for localhost. |
| `--company ID\|NAME` | Paperclip company. Optional when there is only one. |
| `--project ID\|NAME` | Project for the routine and its issues. Default: an open project named "Coolhand optimizations", created if missing. Install never attaches a workspace: if the project has none, attach the repository to it in Paperclip before the lead can triage or implement. |
| `--daily-cap N` | Most implementation issues the heartbeat opens per day, saved for it. Default 3. |
| `--webhook` | Also add a webhook trigger; its URL and secret are shown once. |
| `--bind-key-to-lead` | Also bind the same secret to the lead agent's environment as `COOLHAND_PRIVATE_KEY`, so the lead's `claim-optimization`, `complete-optimization` and `close-optimization` calls act as this client. Off by default, because the lead is an LLM agent and the private key can read everything for the client; a notice is printed when it is on, and a reminder when it is off. A re-run without the flag removes the binding. A stored login on the machine, or a `COOLHAND_PRIVATE_KEY` exported by the host's shell startup files, can still win over the bound key; see [paperclip.md](./paperclip.md#which-key-the-lead-really-uses). |
| `--skill NAME` | Skill to import from `Coolhand-Labs/skills` (repeatable; replaces the default, `coolhand-triage`). |
| `--uninstall` | Remove the agent, routine and secret this command created, and the lead agent's key binding. Issues, the project and skills are left alone. The terminated agent may remain if Paperclip's delete fails; see [paperclip.md](./paperclip.md#uninstall). |
| `--dry-run` | Print the planned changes and API calls (secrets redacted), including the write to `~/.coolhand/paperclip.json`, without changing anything. |
| `--adopt` | Take over the one existing routine and secret with the Coolhand names that this command did not create (the secret value is replaced); both are then marked as managed. Without it, install refuses them. Not allowed with `--uninstall`. |
| `--allow-untested-version` | Continue on a Paperclip version this CLI was not tested with. |
| `--client-id ID` | Stored client whose private key is stored in Paperclip. |
| `--json` | Emit JSON output instead of human-readable text. |

Any other flag is rejected with `INVALID_ARGS`, as `paperclip heartbeat` does, so a typo such as `--dryrun` cannot run a real install. Boolean flags take no value: `--dry-run=true` is rejected too (see [Boolean flags take no value](#boolean-flags-take-no-value)).

### paperclip heartbeat

```bash
coolhand paperclip heartbeat [--dry-run] [--allow-untested-version] [--client-id ID] [--json]
```

What the Coolhand agent that `paperclip install` creates runs on each routine fire; it is not meant to be run by hand. It reads the saved install settings and the Paperclip run environment (`PAPERCLIP_API_KEY`, `PAPERCLIP_RUN_ID`, `PAPERCLIP_AGENT_ID`, and optionally `PAPERCLIP_API_URL` and `PAPERCLIP_COMPANY_ID`), pulls new optimizations, opens weekly, triage and implementation issues for the lead agent, reconciles issue state back into Coolhand (only issues the Coolhand agent created, or a person created in its project, and only `https` pull request links), and always closes its own run issue with a summary. No LLM is involved. It authenticates to Coolhand with `COOLHAND_PRIVATE_KEY` (injected by the install) and prefers it over any stored client. Details and limits: [paperclip.md](./paperclip.md#heartbeat).

| Flag | Description |
|---|---|
| `--dry-run` | List the Paperclip and Coolhand writes it would make without sending any, and leave the run issue open. Reads are real, so it still needs the run environment. |
| `--allow-untested-version` | Continue on a Paperclip version this CLI was not tested with. |
| `--client-id ID` | Stored client to use when `COOLHAND_PRIVATE_KEY` is not set. |
| `--json` | Emit the summary as JSON instead of one line of text. |

## Agent Integration

### wildcard / complaint-box / report-blocker

```bash
coolhand wildcard --complaint "..." --agent-name "..." [--no-evidence] [--log-id ID] [--client-id ID] [--json]
```

`complaint-box` and `report-blocker` are aliases for `wildcard`.

When an agent is blocked — because a capability does not exist in its environment, or because a task would take too long to complete — it can record the blocker and receive an unambiguous "stop and move on" response. The de-loop message always fires — even if recording fails — because the blocker is real regardless of whether the server is reachable. Recording is best-effort: if no client can be resolved (not logged in, no default set in non-interactive mode, or a private-only login with no public API key), the complaint is saved locally and uploaded once credentials are available.

| Flag | Description |
|------|-------------|
| `--complaint` | Required. Description of what the agent cannot do, or why the task would take too long |
| `--agent-name` | Required (or set `COOLHAND_AGENT_NAME`). Name of the calling agent |
| `--no-evidence` | Don't attach the session's recent turns to the report as evidence (see below) |
| `--thinking TEXT` | **Deprecated.** Not needed: evidence is attached automatically. Still accepted for backward compatibility, and when given it is sent as the evidence instead of the transcript |
| `--log-id ID` | Optional. Ties the complaint to a specific LLM request log |
| `--client-id ID` | Use a specific stored client (also `COOLHAND_CLIENT_ID` env var) |
| `--json` | Emit JSON output |

**Evidence.** The agent supplies only `--complaint`. `wildcard` looks for the transcript of the session it is running in and, when it finds one, sends the last few turns (up to six exchanges, 8,000 characters in all, newest kept) as the report's `original_output`. That is the user's prompts (so anything pasted into a prompt is included, which is why redaction matters), the assistant's text, the tool calls (name and input, capped) and any tool errors. The agent's thinking blocks are not included. Every string is run through the secret scrubber before it is capped, and redaction is pattern-based, so it catches likely secrets, not everything. The transcript is found from `CLAUDE_CODE_SESSION_ID` (Claude Code; if it is set but its transcript isn't found under `~/.claude/projects`, nothing is attached rather than guessing; a relocated `CLAUDE_CONFIG_DIR` is not followed) or `CURSOR_TRANSCRIPT_PATH` (Cursor; it must be a regular `.jsonl` file under `~/.cursor`, and never a symlink) when set; otherwise the most recently written Claude Code transcript for the current directory is used and, if there is none, the newest GitHub Copilot or Claude Cowork one, but only if it was written in the last 10 minutes. With no transcript the report is filed without evidence. Claude Code names its project folder after the directory it was started in, so the fallback finds nothing if the agent has since moved to a subdirectory; `CURSOR_TRANSCRIPT_PATH` is taken from Cursor's documentation and unverified (see [hook capture](./hook-capture.md)). When no API key is available the report, evidence included, is saved to `~/.coolhand/pending/` and uploaded on the next `coolhand login`. Without a session id the guess can pick another session that was just written to (Copilot and Cowork transcripts are not matched to the current directory), so pass `--no-evidence` where that matters. Pass `--no-evidence`, or set `COOLHAND_CAPTURE_DISABLED=1`, to attach nothing. An explicit `--thinking` is still sent, even with `--no-evidence`.

**Reference number.** When the server's response includes a reference number for the report, it is printed after the de-loop message (`Reference: <ref>`) and returned as `reference` in `--json` output (`null` when there is none).

### capture-turn

```bash
coolhand capture-turn --agent claude|copilot|cursor [--skill NAME|PATTERN] [--api-key KEY] [--base-url URL] [--skill-version V] [--anonymous] [--no-declare]
```

Agent hook entrypoint. An AI agent runs it after every turn and pipes the hook's JSON payload to stdin; `capture-turn` sends that turn to Coolhand as one LLM request log: `request_body.messages` is the conversation since the skill was invoked (prompts, thinking, tool calls, tool results and replies, redacted and capped), ending before this turn's reply, and `response_body` is this turn's final reply (see [The conversation so far](./hook-capture.md#the-conversation-so-far)). It authenticates with a **public** API key given on the command line or in `COOLHAND_API_KEY`, so the person using the agent never logs in. It does not read the stored config, ignores `--client-id`, and never prompts.

A hook must not disturb its agent, so `capture-turn` always exits 0 and writes nothing to stdout or stderr. Failures are appended to `~/.coolhand/capture-turns/hook.log`, and turns that could not be delivered are saved to `~/.coolhand/pending/` and replayed after the next successful send. With no key it sends nothing. A mistyped flag is logged there as well rather than printed, unless a person runs the command in a terminal. Each turn is attributed (`metadata.tester`) to `COOLHAND_CAPTURE_USER` if set, otherwise the git email, otherwise an anonymous machine id; see [Who ran it](./hook-capture.md#who-ran-it). Set `COOLHAND_CAPTURE_DISABLED=1` to make the command do nothing at all.

Supported agents are `claude` (Claude Code's `Stop` hook), `cursor` (**unverified**: built from Cursor's documentation and not yet run in Cursor; it reads Cursor's `beforeSubmitPrompt`, `afterAgentResponse` and `stop` payloads or a Claude-shaped `Stop` payload, and `--skill` must be a plain name, not a pattern) and `copilot` (VS Code GitHub Copilot's `Stop` hook; reads the turn from the `transcript_path` in the payload, and **needs `--skill`**: a Copilot hook runs for every chat in the workspace, so it sends only when the transcript shows that skill was invoked; `--skill '*'` or `--skill 'acme-*'` makes one hook serve every skill, or every skill whose name starts with `acme-`). See [docs/hook-capture.md](./hook-capture.md) for how to wire it into a skill.

| Flag | Description |
|------|-------------|
| `--agent claude\|copilot\|cursor` | Required. Which agent's hook payload to expect |
| `--skill NAME` | Optional for `claude`, **required for `copilot`** (which sends only chats that invoked this skill, and nothing without it), and for `cursor` a plain name only (a pattern sends nothing). Skill that enabled the hook. A value ending in `*`, or one that joins alternatives with `\|`, is a pattern, for a hook that runs in every session (a Copilot hook file, or a Claude Code plugin's hook): `'*'` matches any skill and `'acme-*'` any skill whose name starts with `acme-` (always quote the value: the shell would expand an unquoted `*`, and an unquoted `\|` starts a pipeline). Separate alternatives with `\|` to match several: `'qa-*\|skill-for-qas'` matches any skill starting with `qa-` and the skill named `skill-for-qas`; each alternative is a prefix pattern or an exact name. A `*` anywhere but the end of an alternative is not a wildcard: it is compared as part of a literal name, so it matches nothing in practice. The first matching skill invoked in a session is the one recorded, and the session stays on it. For `claude`, a session counts only if the user invoked a matching skill with a slash command (`/skill` or `/plugin:skill`; a skill the model loads itself does not count), and the match is on the skill's folder name, so the skill's `name:` must equal its folder name. Sent as `metadata.skill`, and it declares the skill's workload, selects the skill text sent as `request_body.system`, and (with `--no-declare`) can be kept as a label only |
| `--api-key KEY` | Public API key only, never a private key. Falls back to `COOLHAND_API_KEY`. Prefer the environment variable where you can: command-line arguments are visible in `ps` |
| `--base-url URL` | Coolhand base URL (default `https://coolhandlabs.com`) |
| `--skill-version V` | Optional. The skill's version; sent as `metadata.skill_version` (never in the declaration). Keep it equal to the skill's frontmatter `version:` |
| `--no-declare` | With `--skill`, don't declare a workload for the skill. By default `--skill NAME` (or the skill a `--skill` pattern matched) declares one workload per skill (`<agent>-skill:NAME`, for example `claude-skill:NAME`) and the log is attached to it; see [the skill's workload, its text and token usage](./hook-capture.md#the-skills-workload-its-text-and-token-usage) |
| `--anonymous` | Attribute turns to the anonymous machine id instead of the git email, and leave out the working directory. Overrides `COOLHAND_CAPTURE_USER` |

### inbox

```bash
coolhand inbox [--repo REMOTE | --repo-auto] [--hook-output claude|plain|json] [--client-id ID]
```

Session-start hook entrypoint: prints one line about the open optimizations that apply to the repository you are in, so a coding agent (or you) is nudged to run the `coolhand-triage` skill (also when optimizations exist but none is matched to a repository yet). Wire it to a Claude Code `SessionStart` hook; see [Optimization inbox at session start](./hook-capture.md#optimization-inbox-at-session-start). It needs a **private** key (`coolhand login --scope private`).

```
2 Coolhand optimizations apply to this repo (1 high impact, 1 assigned and stale), 3 not yet matched to a repo. Run the coolhand-triage skill.
```

The count is the proposed optimizations mapped to this repository. The parenthesis appears when some of them are high impact, or assigned for 7 or more days and still unresolved (stale: [review them](#triage-optimizations) before trusting the assignment). `, N not yet matched to a repo` appears when proposed optimizations have no repository yet. When no optimization is mapped to this repository but some are not yet matched to any repo (every optimization, for a client with no repository access), it prints one line instead, `N Coolhand optimizations aren't matched to a repo yet. Run the coolhand-triage skill to review them.` (`1 Coolhand optimization isn't matched to a repo yet. Run the coolhand-triage skill to review it.` for one), so the nudge is not silent forever. It prints nothing at all only when there are none of either. With `--hook-output json` the object carries the four counts and this line as `message`.

It never waits on the network. It prints from a local cache, `~/.coolhand/cache/inbox/<hash>.json`, where the hash is of the normalized remote (`host/owner/name`, so SSH and HTTPS clones share an entry) and of the stored client and server it was fetched with, so switching client never shows another account's counts. When the cache is missing or older than 15 minutes it starts a detached background process that calls `GET /api/v2/optimizations/inbox?repo=<remote>` (5 second timeout) and rewrites the cache, so the first run in a repository prints nothing and the next session start shows the answer. A failed refresh keeps the last answer, which stops being shown after 7 days, and is not retried until the interval has passed again. Only the normalized remote is sent: no code, paths, or credentials embedded in the remote.

It always exits 0 and prints nothing but the line. No key (nothing is then started in the background), offline, a server error, not a git repository, a remote it cannot parse and a mistyped flag all end silently; each is appended to `~/.coolhand/capture-turns/hook.log` (the `capture-turn` log), unless you run the command by hand in a terminal, where a bad flag is reported. It needs the server's `GET /api/v2/optimizations/inbox` endpoint; against an older server the refresh fails quietly and nothing is shown.

| Flag | Description |
|------|-------------|
| `--repo REMOTE` | The repository's git remote, SSH or HTTPS |
| `--repo-auto` | Use `git remote get-url origin` in the current directory. This is the default when no `--repo` is given; it cannot be combined with `--repo` |
| `--hook-output plain\|claude\|json` | `plain` (default) prints the line. `claude` prints only the `SessionStart` hook JSON, `{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"<line>"}}`, which Claude Code adds to the session's context. `json` prints the four counts and the line as `message`. Each prints nothing when there is no line |
| `--client-id ID` | Use a specific stored client. Unlike other commands it never prompts: with several stored clients and no default it stays silent. With no stored client, `COOLHAND_PRIVATE_KEY` is used |
