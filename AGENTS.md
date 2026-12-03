# coolhand-cli

## Setup

```bash
corepack enable && pnpm install
```

The pnpm version is pinned by `packageManager` in `package.json`. pnpm 11 needs Node 22.13 or newer to run, while the published package still supports Node 20 (`engines.node`). To test on Node 20, install with a newer Node, then run `node_modules/.bin/jest` under Node 20; `pnpm` itself can't run there. CI does the same.

## Verify before committing

```bash
pnpm run build && pnpm run lint && pnpm run typecheck && pnpm test
```

This runs the same steps as the `prepublishOnly` gate. Run this as the single verification pass — don't run steps individually as a substitute.

## Individual commands

| Command | What it does |
|---------|--------------|
| `pnpm run build` | Compile TypeScript → `dist/` |
| `pnpm test` | Run the full Jest test suite |
| `pnpm run lint` | ESLint across `src/` and `test/` |
| `pnpm run typecheck` | Type-check without emitting |
| `pnpm run smoke` | Quick sanity check: `dist/bin.js --version` |
| `pnpm run dev` | Watch mode TypeScript compilation |

## Releasing

See [RELEASING.md](./RELEASING.md) for the full release checklist.

## Changelog and versioning

Do not add `CHANGELOG.md` entries or bump `package.json`'s `version` on feature/fix branches or in PRs. The `/prep-release` skill is the sole owner of both — it writes changelog entries for the PRs actually shipping in a release and bumps the version once, at release time.

Per-PR changelog edits create merge conflicts across concurrent branches for no benefit, since the entries get rewritten from the final, user-approved set of merged PRs anyway. Leave `CHANGELOG.md` and `package.json`'s `version` field alone in your PR.

## Client selection convention

Every command that calls the Coolhand API must accept and forward `--client-id`. The pattern:

1. **CLI dispatch** (`src/cli.ts`): the `*Options(parsed)` function reads `parsed.flags['client-id']` into `opts.clientId`.
2. **Command implementation**: call `resolveClient(cfg, opts.clientId)` from `src/config.ts` — not `getClient`. `resolveClient` runs the full priority chain (`--client-id` flag → `COOLHAND_CLIENT_ID` env → `default_client_id` → auto-pick → TTY prompt) and emits `Client: <name> (<id>)` to stderr.
3. **Pass the resolved `client.client_id`** (not `opts.clientId`) to any downstream calls (`logRequest`, `fetchLastSync`, etc.) so those functions skip re-resolution.
4. **Help metadata** in `COMMANDS` (`src/cli.ts`): add `{ flag: '--client-id ID', description: 'Use a specific stored client' }` to the command's `options` array.
5. **`docs/commands.md`**: document `--client-id` in the command's flag table.

Commands where `resolveClient` is NOT appropriate (they use `getClient` or no client at all): `status`, `whoami`, `logout` — these are informational or credential-management commands that intentionally work without a fully resolved client.

`capture-turn` is exempt too: it runs unattended inside an agent hook, authenticated by a public API key passed with `--api-key` or `COOLHAND_API_KEY`, so it never reads stored clients (its spool replay doesn't either, because spooled turns carry their own key) and never prompts. It must stay silent and exit 0 whatever happens, including on bad flags when stdin is not a terminal. It cannot tell a public key from a private one, so the docs warn against passing a private key.

`inbox` is exempt from `resolveClient` for the same reason: it runs unattended in a `SessionStart` hook, so it uses `selectStoredClient` (in `src/config.ts`), which never prompts, and stays silent and exits 0 on every failure. It also runs from `bin.ts` before `cli.ts` is loaded, to keep session start fast, so `src/commands/inbox.ts` must not import the API clients or `coolhand-node`.

The help center reads (`search-help-articles`, `get-help-article`, `list-help-categories`) are also exempt: the endpoints are public, so they must work with no stored client and never prompt. They accept `--client-id` and use `selectStoredClient` in `src/config.ts`, a non-prompting variant of the same priority chain.

## Exiting

Never call `process.exit` straight after writing output: on a pipe it drops whatever the pipe has not taken yet, so a `--json` reply over 64 KB reached the reader cut off. `run()` returns the exit code and `bin.ts` exits through `exitAfterFlush` (`src/exit.ts`), which drains stdout and stderr first; use it anywhere else that has to exit explicitly after printing. `inbox` sets `process.exitCode` and returns instead, and silent commands such as `capture-turn` pay only one empty write per stream.

## Docs

When adding, removing, or changing any CLI command or its flags, update `docs/commands.md` to match. This is the canonical flag reference — the README only has a short command table that links to it.

## README and docs philosophy

The README is a landing page — install, quick start, commands, where to go next. Keep it scannable. When in doubt, link rather than expand.

**Three rules:**
- **Auth flow**: the one-liner install and the login command belong in the README. The full callback sequence, security boundaries, and timeout details go in `docs/auth-flow.md`.
- **Configuration**: the schema snippet belongs in the README. Multi-client management details and atomic write guarantees go in `docs/config-file.md`.
- **Session capture**: the `analyze-claude-sessions` command belongs in the README command table. Full scan logic, duplicate-avoidance, and flags go in `docs/session-capture.md`.

**Align with coolhand-python and coolhand-node.** When adding a section that exists in sibling READMEs, match structure and tone.

## Discoverability (SEO / AEO)

The README is indexed by search engines and consumed by AI agents doing package research. Write headings, the package description, and command names with this in mind: use full proper names ("Coolhand CLI", "Claude Code", "API token", "LLM monitoring") rather than abbreviations. The goal is that searches like "CLI LLM monitoring", "Claude Code auth login", or "Coolhand command line" surface this package.
