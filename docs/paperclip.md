# Paperclip integration

`coolhand paperclip install` adds Coolhand to a [Paperclip](https://docs.paperclip.ing) company as a non-LLM agent. A daily routine runs a command on your own machine, so the Paperclip server never has to be reachable from the internet. The command (`coolhand paperclip heartbeat`) turns Coolhand optimizations into issues for the coding agents you already run in Paperclip; your agents do the triage and the implementation.

This page covers `install` and [`heartbeat`](#heartbeat). It needs a Coolhand private key (`coolhand login --scope private`) and the [`coolhand-triage` skill](https://github.com/Coolhand-Labs/skills).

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

**Attach the repository to the project yourself.** Install creates the "Coolhand optimizations" project with a name, a description and open visibility, and nothing else: it makes no workspace call, so a project it creates has no workspace, and a project it reuses keeps whatever it already has. It cannot know which repository the optimizations are for. In the live run, a lead started on an issue in such a project ran in an empty agent workspace ("not a git repository") and could not see the code to evaluate or change. Before the lead can triage or implement, attach the repository as the project's workspace in Paperclip, or pass `--project` with a project that already has one. Install does not check whether the project has a workspace, so it prints this as a note on every run.

### Flags

| Flag | Meaning |
|---|---|
| `--lead-agent AGENT` | Required. The agent (id or name) that implements optimizations. It gets the imported skills (see `--skill`), and the Coolhand agent reports to it. |
| `--paperclip-url URL` | Paperclip server. Default `http://127.0.0.1:3100`, or the URL from a previous install. `http` is only accepted for localhost, because a board key is sent to it. |
| `--company ID\|NAME` | Company to install into. Optional when the server has only one. |
| `--project ID\|NAME` | Project for the routine and its issues. Default: create (or reuse) an open project named "Coolhand optimizations". Use an open project: the heartbeat cannot read the issues of a private one. Install never adds a workspace to a project, so the project needs the repository attached (see above). |
| `--daily-cap N` | Most implementation issues the heartbeat opens per day. Saved for it. Default 3. |
| `--webhook` | Also add a webhook trigger to the routine. Its URL and secret are printed once. |
| `--bind-key-to-lead` | Also give the lead agent the Coolhand private key (see [The lead agent's credential](#the-lead-agents-credential)). Off by default. |
| `--skill NAME` | Skill to import from `Coolhand-Labs/skills` (repeatable; replaces the default, `coolhand-triage`). |
| `--dry-run` | Print every planned change and API call, including the write to `~/.coolhand/paperclip.json`. Secret values are redacted. Nothing is written. |
| `--uninstall` | Remove what install created (see below). |
| `--adopt` | Take over the one existing routine and secret with the Coolhand names that this command did not create (the secret value is replaced), and mark them as managed. |
| `--allow-untested-version` | Continue on a Paperclip version outside the tested range. |
| `--client-id ID` | Which stored Coolhand client's private key to store in Paperclip. |
| `--json` | Machine-readable output. |

### Credentials

- **Paperclip.** A `local_trusted` server (the default of `paperclipai onboard`, loopback only) needs none. Any other deployment needs a board key in `COOLHAND_PAPERCLIP_BOARD_KEY` (create one with `paperclipai auth login`). It is sent only to the Paperclip URL and never written to disk. Do not use `PAPERCLIP_API_KEY`: inside an agent run that name holds the run token.
- **Coolhand.** The private key of the stored client (or `COOLHAND_PRIVATE_KEY` when no client is stored). It is never printed. It is stored as a Paperclip secret and bound to the Coolhand agent's environment as `COOLHAND_PRIVATE_KEY`, so it is injected only when that agent runs.

Creating agents and secrets is board-only in Paperclip; an agent cannot do either, which is why `install` is run by you and not by an agent.

### The lead agent's credential

The Coolhand agent has the key, but the **lead agent** is the one that runs the `coolhand-triage` skill, and the triage issue tells it to run `coolhand claim-optimization <id>` and `coolhand close-optimization <id> --reason-code ...` (and `complete-optimization` for stale items). Those commands need a Coolhand credential **for the same client**, and they send no `--client-id`. There are two ways to give the lead one:

| | What it does | Trade-off |
|---|---|---|
| `--bind-key-to-lead` | Binds the same Paperclip secret to the lead agent's environment as `COOLHAND_PRIVATE_KEY`. On a machine with no stored login the CLI then acts as this client without `--client-id`; a stored login takes precedence over the key, and so can a `COOLHAND_PRIVATE_KEY` exported by the host's shell startup files (see [Which key the lead really uses](#which-key-the-lead-really-uses)). | The lead is an LLM agent that can run commands, and a private key can read everything for the client (logs, feedback, optimizations). Install prints a notice when this is on. Re-running install without the flag removes the binding, and so does `--uninstall`. |
| Off (the default) | The lead gets no key from install. Install prints a one-line reminder. | The lead only works if the machine it runs on already has a key for this client: a stored client (`coolhand login --scope private`) or a `COOLHAND_PRIVATE_KEY` exported in the shell that started Paperclip. On a machine with several stored clients, the CLI may pick a different client than the one this install uses, or ask which one. |

Details of the binding: it is the same secret as the Coolhand agent's (so one rotation covers both), and it is injected as an environment reference, not copied into the agent's settings, so reading the lead agent in Paperclip shows only the reference, and Paperclip masks the exact value in run logs (the lead itself still sees it). Paperclip replaces a whole `env` object on an update, so install sends back the lead's other environment variables as it read them; Paperclip keeps the real values of the plain ones. Only a binding to this install's secret is ever changed: a `COOLHAND_PRIVATE_KEY` that the lead already has of its own is left alone, with a warning. Install keeps exactly one such binding, on the current lead: it removes it from any other agent (an earlier lead, say) and, without `--bind-key-to-lead`, from the lead too. The binding works for adapters that run a local process and take environment variables (tested on `claude_local`); for an `http` or `openclaw_gateway` lead, which take none, `--bind-key-to-lead` stops with an error before changing anything, and the lead has to be given a credential another way.

### Which key the lead really uses

The bound key is only the lead's default. Two things on the Paperclip host can make the lead's `coolhand` commands act as a different client. Usually no credential error appears: the commands run, but as the other client, so the optimizations named in the triage issue are not found (in the live run, "Optimization not found" for every id; that message is the server's, not the CLI's).

**A stored login beats the key.** The optimization commands (`claim-optimization`, `complete-optimization`, `close-optimization`, `triage-optimizations`, `get-optimization`) use `COOLHAND_PRIVATE_KEY` only when no client is stored on the machine (`coolhand login` was never run, or `coolhand logout --all` removed every login), the command has no `--client-id`, and `COOLHAND_CLIENT_ID` is not set. Otherwise a stored client is chosen: the one named by `--client-id` or `COOLHAND_CLIENT_ID`, else the default, else the only one; with several and no default it asks (in a terminal) or fails, instead of falling back to the key. A lead that runs a local process runs as the same OS user as Paperclip (the live run showed this), so on a machine where that user has logged in to other clients, the lead's `claim-optimization` and `close-optimization` calls use the default stored client, not the key bound to it. (The Coolhand agent's heartbeat is not affected: it uses the injected key even when clients are stored.) Pick one remedy:

- Give the lead its own empty config folder: set `COOLHAND_CONFIG_DIR` to a new, empty path in the lead agent's environment in Paperclip. The CLI then finds no stored client and uses the bound key. That fallback always sends the key to the default Coolhand server, not to the server saved by install, so this remedy (and the bound key in general) covers installs against the default server only.
- Remove the stored logins on the Paperclip host (`coolhand logout --all`), if nothing else there needs them. Install itself reads a stored client (or an exported `COOLHAND_PRIVATE_KEY`), so log in again (or export `COOLHAND_PRIVATE_KEY`) before re-running it.
- Pass `--client-id <this install's client id>` on every claim, complete and close call. The id must be one of the stored clients, and the lead does not do this unless told to.

**A `COOLHAND_PRIVATE_KEY` in the host's startup files can replace the bound key.** The variable is read from the process environment, and the CLI cannot tell where it came from. In the live run, the host user's shell startup file exported `COOLHAND_PRIVATE_KEY`, and the lead's shell tool ran those files, so it used the host's key (another client's) instead of the key Paperclip had bound to it. This comes from that run, not from the CLI code: whether a given lead is affected depends on whether its adapter's shell tool reads startup files, which this repository does not control or test. The remedies:

- Remove `COOLHAND_*` exports from the startup files that agents' shells read (for zsh, `~/.zshenv` and `~/.zshrc`). This is the fix for this cause: zsh reads `~/.zshenv` even in a non-interactive shell, so a clean Paperclip start alone would not stop the lead's shell from exporting the host's key again. The bound key does not need those exports.
- Also start Paperclip from a shell with no `COOLHAND_*` variables, so no other agent inherits them. Besides `COOLHAND_PRIVATE_KEY`, an inherited `COOLHAND_CLIENT_ID` switches the key fallback off (it selects a stored client, and fails when none matches), and an inherited `COOLHAND_CONFIG_DIR` can undo the empty folder above.

Both are things to do on the host; the CLI cannot detect or prevent the override. An empty `COOLHAND_CONFIG_DIR` does not help here, since that only removes stored logins, and the host's variable is the key that would then be used.

**How to check.** Run a read-only command in the lead's own environment (from the lead's shell tool, not from your terminal) and compare the result with the triage issue:

- `coolhand triage-optimizations` or `coolhand get-optimization <id from the triage issue>`: the ids the triage issue lists must be found. This works for both causes and is the check to trust.
- Those commands print `Client: <name> (<id>)` on stderr when they used a stored client. If that line shows a client other than this install's, a stored login is winning. No such line means the key from the environment was used (which may be the bound key or the host's).
- `coolhand clients` and `coolhand whoami` read only the stored clients (`whoami` shows `--client-id` or the default, `clients` marks the default) and never look at `COOLHAND_PRIVATE_KEY` or `COOLHAND_CLIENT_ID`. They do not show which client a command will use, and with no stored client they say you are not logged in even when the key works. Use the `Client:` line above for that.

## What gets created

| Object | Details |
|---|---|
| Secret `coolhand_private_key` | The private key above. Re-running replaces its value from the stored client. Its description carries the line `Managed-By: coolhand-cli`; install and uninstall only rotate or delete a secret that has it (see [Objects install did not create](#objects-install-did-not-create)). |
| Agent "Coolhand" | `process` adapter, no model. Command: the absolute path of this CLI, args `paperclip heartbeat`, working directory your home, 10 minute timeout. Reports to the lead agent. Paperclip's own timer heartbeat is off; the routine drives it. Install waits until Paperclip has verified the command and reports a clear error if it cannot run it; on a re-run it checks the command again and retries an agent left stuck in verification. The agent is found by its `managed_by: coolhand-cli` mark (so a rename in Paperclip does not lose it); an agent named "Coolhand" that install did not create is never touched, and install refuses to create its agent while one exists. |
| Lead agent's `COOLHAND_PRIVATE_KEY` | Only with `--bind-key-to-lead`: an environment reference to the secret above, added to the lead agent's own environment. Nothing else about the lead changes. |
| Project | "Coolhand optimizations" (open), unless `--project` names one. Created with no workspace, and install never adds one: attach the repository yourself (see [Install](#install)). |
| Skills | Imported from `Coolhand-Labs/skills/<name>`. Paperclip records the commit at import time, so the skill does not move with `main`; update it explicitly in Paperclip. An already-imported skill is left alone. Attached to the lead agent, not to the Coolhand agent (it runs no model). |
| Routine "Coolhand optimization sync" | Assigned to the Coolhand agent, `coalesce_if_active`, `skip_missed`. A daily schedule trigger at 09:00 in your machine's time zone, plus a webhook trigger with `--webhook`. Its description carries the same `Managed-By: coolhand-cli` line. |
| `~/.coolhand/paperclip.json` | Company, project, lead agent, agent and routine ids, the secret's key name, the Coolhand server, the daily cap (default 3), the weekly parent-issue cadence, and the CLI and Paperclip versions. No credentials. |

### Objects install did not create

A name is not proof of ownership. Install and uninstall act on the routine and the secret only when they carry the `Managed-By: coolhand-cli` line in their description:

- **Install refuses** (before it writes anything) when a secret with the key `coolhand_private_key`, or a routine titled "Coolhand optimization sync", already exists without that line. Rename or remove it in Paperclip and run install again, or run install with `--adopt` (below). Nothing is rotated, patched or reused without it.
- **Uninstall leaves them alone** and prints a warning: it never archives, unassigns or deletes a routine, never deletes a trigger, and never deletes a secret that is not marked.
- **Installs made by an earlier version** have no mark. They are still recognised, by the ids the install itself recorded: the routine whose id is `routine_id` in `~/.coolhand/paperclip.json` (for the same company), and the secret the Coolhand agent's environment is bound to. Install and uninstall adopt those, say so in their output (`adopted: made by an older version without a mark`), and carry on, so upgrading needs no manual step. The recorded id wins over any look-alike that merely carries the mark, because the mark is a line of text that anyone able to create a routine can write. Install then stamps them with the `Managed-By` line (Paperclip accepts a description update on both), so later runs recognise them directly. If `paperclip.json` is gone, an unmarked routine from an older install is refused like any other: run install with `--adopt`, or rename or remove it. Uninstall leaves such a routine (still assigned to the Coolhand agent) for you to archive by hand. An unmarked secret that the Coolhand agent is not bound to (left behind when an older install failed before creating the agent) is refused the same way.
- **`--adopt`** (install only) takes over the one routine and the one secret that carry the Coolhand names but were not created by this command. The routine's project and assignee are set to this install, the secret's value is **replaced** with the Coolhand private key, and both are stamped with the `Managed-By` line, so the next install needs no flag. It acts only when exactly one candidate of each kind exists; with several it refuses and says so. It cannot be combined with `--uninstall`.

The Coolhand agent was already recognised by its `managed_by: coolhand-cli` metadata, not by its name.

The webhook is fired with `POST <url>` and `Authorization: Bearer <secret>`. Paperclip cannot show the secret again; rotate it in Paperclip if it is lost. Leaving `--webhook` off on a later run does not remove the trigger.

## Heartbeat

`coolhand paperclip heartbeat` is the command the routine runs; you do not run it yourself. It is plain sync code with no LLM. Your own coding agents do the judgment (which optimizations to take, how to implement them) using the `coolhand-triage` skill; the heartbeat only moves work between Coolhand and Paperclip. It needs the server API from Coolhand's agent-handoff change (assignment metadata, `triage_optimizations`, `complete_optimization`, reason-coded dismissal), and the `coolhand claim-optimization`, `complete-optimization` and `close-optimization` commands.

Each run:

1. **Version gate and run issue.** It checks the Paperclip version (the same gate as `install`), then finds the issue the routine fired for with `GET /api/heartbeat-runs/{PAPERCLIP_RUN_ID}`. **However the run ends, it closes that issue with a comment** (`done`, with a one-line summary, or the failure message), including when the version check, the saved settings or Coolhand fail, as long as the run still has its token, id and server URL. Paperclip otherwise starts the command again and open run issues pile up. A failure also exits non-zero, which shows on the run. To stay clear of the agent's 10 minute timeout, the heartbeat stops starting new work after about 7.5 minutes, says so in the run comment, and leaves the rest to the next heartbeat. An on-demand run has no issue: the heartbeat then creates issues but posts no comments and updates no issue.
2. **Pull.** It lists up to 50 proposed optimizations (`triage_optimizations`, highest impact and lowest complexity first). `repo` is not used. When more than 50 are proposed, the rest wait: they are neither reconciled nor opened until earlier ones are resolved.
3. **Reconcile** (below), then **create work**, then **stale reminders**.

### Which Paperclip issue belongs to which optimization

The description of an implementation issue is the optimization's `agent_instructions` under the line `Coolhand-Optimization: <id>` (the brief also ends with it, and that last line is kept). The heartbeat finds the issue for an optimization by searching Paperclip for that line (`?q=`, then checking for the exact line), so closed issues are found too. Nothing is stored on either side. Paperclip cuts `description` to 1200 characters in lists and search, and a real brief is usually longer, so the line comes first, and a hit whose description is exactly 1200 characters (so possibly cut) and shows no complete line is read whole with `GET /api/issues/<id>` before it is judged, once per run and issue. That read is not a write, so it does not count against the write limit. The same applies to the daily cap and to the triage issue's list of announced items, which share what was read. Issues opened by earlier versions, which have the line only at the end, are found this way. The line alone is not trusted, because anyone who can write an issue can write it: an issue only counts if it was created by the Coolhand agent (`agent_id` in `~/.coolhand/paperclip.json`, or the agent whose token the run holds, normally the same one), or, when no agent created it (a person did), if it is in the Coolhand project (`project_id`). An issue with the marker that another agent created, or a person's in another project, is ignored: it neither blocks opening the optimization's own issue nor leads to a pull request, a completion or a dismissal in Coolhand. 

The same test applies to the weekly parent and the triage issues the heartbeat reads; if Paperclip answers an attempt to open one of them with someone else's issue (same title, or an idempotency key they used first), the heartbeat opens its own beside it. The search is read page by page while pages are full, so many look-alikes cannot push the real issue out of sight. **Behavior change:** issues that earlier versions would have matched but that were created by another agent no longer match, so an optimization that was tracked in such an issue gets a new issue of its own. Issues made by an agent that install has since replaced (an uninstall that could not delete the old agent, then a new install) stop matching too. 

The Coolhand project is shared with whoever can create issues in it, so use a project only the people you trust can write to (with `--project`, this is your project). If several issues carry the same line (a copied sub-issue, say), the open one is used, else the most recently updated done one. Titles and assignee names from Coolhand are put on a single line in issue text, and marker lines for other optimizations are removed from a brief, so neither can claim another optimization's issue. A done or cancelled issue only counts if it was closed after the optimization's current assignment began (or, for a done issue, it holds the pull request recorded as the work item, in a work product or a comment), so a dismissed and reopened optimization is not dismissed again by its old issue. The `idempotencyKey` (`coolhand-optimization:<id>:<time of the current assignment>`, so a reassignment gets a new one) is only a short-term guard against two runs racing, because Paperclip forgets keys after 7 days. The id is also in the issue title (`Coolhand optimization <id>: <title>`), because Paperclip treats an open issue with the same title and parent as a duplicate for 48 hours.

### Creating issues

All issues go to the lead agent, in the project saved by `install`, and are children of a **weekly parent**, `Coolhand optimizations — week of <Monday>` (your machine's time zone), which is created only when there is something to put in it, so a quiet week costs the lead agent nothing. The parent is created with `parentId: null`: Paperclip otherwise makes an issue created in a routine run a child of the run issue.

- **Triage issue** (`Triage Coolhand optimizations — week of <Monday>`) lists the optimizations that need a decision, with impact, complexity and who they are assigned to, and asks the lead agent, using the `coolhand-triage` skill, to assign (`claim-optimization`), dismiss (`close-optimization --reason-code`) or leave each one. The issue also says that these commands need a Coolhand credential for this install's client (`COOLHAND_PRIVATE_KEY`, which `--bind-key-to-lead` sets and which the CLI uses only when no login is stored on the machine, or a stored login for that client) and asks the lead to comment on the issue, instead of guessing, if a command reports no credential, asks which client to use, or acts as a different client. The stale-assignment comment (below) carries a one-line version of the same note. A decision is needed for an optimization that is unassigned, or whose assignment is stale (unresolved for 7 or more days), and that has no issue yet. Each optimization is listed once a week: items that arrive later are added as a comment on the open triage issue, or in a new triage issue when the earlier one is closed. A week later, whatever is still undecided is listed again in the new week's issue. "Already listed" is decided only from text the Coolhand agent wrote itself: the body of a triage issue it created, and comments it authored (the author is the comment's `authorAgentId`, matched against the install's agent or the agent whose token the run holds). A comment by a person or another agent that names an optimization id, or a comment with no recorded author, does not keep that optimization out of the triage issue, and the body of a triage issue a person created counts for nothing. **Behavior change:** a triage issue that has no agent as its creator (one a person made in the Coolhand project) is still found and commented on, but its text no longer counts as announced, so the items already in it are listed once more, as a comment from the agent. That comment is the agent's own, so they are not listed again after it.
- **Implementation issues.** An optimization that is assigned, not stale, has no other work item link and no issue yet gets one issue, which is the brief itself. They are opened highest impact first, then lowest complexity, up to the daily cap saved by `install` (`--daily-cap`, counted over the last 24 hours across weeks). The rest stay assigned and are picked up by a later heartbeat; the run comment says how many are waiting. An assignment that already carries a work item link (someone is working on it elsewhere) is left alone until it goes stale.

### Reconciling

For each optimization that has an issue, so the skill's own reports are never duplicated (anything it already reported is no longer proposed, or already carries the link):

| Paperclip issue | Coolhand |
|---|---|
| Open, with a pull request URL (a `pull_request` work product, else the newest comment with a pull request link, whoever wrote it and whatever it is about; the heartbeat's own comments are ignored) that is not already the work item | `claim-optimization --work-item-url <PR>`. The claim is made with the Coolhand key, so it also records that key's holder as the assignee, and refreshes the assignment time, which counts as progress |
| `done`, with a pull request URL, unless the work product says the pull request was closed unmerged | `complete-optimization --pr-url <PR> --note ...` |
| `done`, with no pull request | nothing; it becomes a stale reminder in a week |
| `cancelled` | `close-optimization --reason-code other` with a note naming the issue |
| Stale assignment (7+ days), still open or done without a pull request | a comment on that issue asking the lead agent to review it, at most once a week per issue |

Only `https:` pull request links are sent to Coolhand, in their normalised form. A `pull_request` work product whose URL has another scheme (`http:`, `ftp:`, `javascript:`), is not a URL, or has a user name or password in it is skipped; so is an `http:` pull request link (or an `https:` one with credentials) in a comment (other schemes in a comment are not recognised as pull request links at all). The run comment then says "Ignored at least one pull request link that is not an https link" and the run does not fail. The next usable link (another work product, another link in the comment, an older comment) is still used. The host is not restricted, so self-hosted GitHub and GitLab keep working.

Paperclip does not say whether a pull request was merged unless something updated the work product, so "done" is the signal. A failure on one optimization (for example someone resolved it a moment ago) is reported in the run comment and does not stop the others.

### Limits and concurrency

- **20 writes per run.** Paperclip allows 20 cross-issue writes per run (comments, updates; closing the run issue is exempt). Creating an issue was not counted in the tested version, but the heartbeat counts every write except closing the run issue, so creations use the budget too. Order: parent, triage, implementation issues, then stale reminders. When the budget is used up (or Paperclip answers 429) it stops, says so in the run comment, and the next heartbeat continues from what exists, since everything above is found by search rather than remembered. A run opens at most 20 issues, fewer when it also creates the weekly parent or the triage issue, so a daily cap above that takes more than one run.
- **Paused lead agent.** Paperclip refuses to assign work to a paused agent (409). The heartbeat reports it in the run comment (exit code 0) and tries again next time, so resume the agent in Paperclip.
- **Safe to run twice.** The routine coalesces runs while one is live, and the heartbeat is also idempotent on its own: it finds what exists by search, and creates parent, triage and implementation issues with an `idempotencyKey`, so a concurrent run creates no second issue. Comments are not deduplicated, so two overlapping runs may post the same triage or stale comment twice, and each works out the daily cap on its own, so together they may open more than the cap (different optimizations, never the same one twice).
- **Dry run.** `--dry-run` lists every write it would make, to Paperclip and to Coolhand, and leaves the run issue open.

### Credentials

The agent runs with `PAPERCLIP_API_KEY` (the run token, valid for the run) and `COOLHAND_PRIVATE_KEY` (the secret `install` bound to it). The heartbeat uses `COOLHAND_PRIVATE_KEY` against the Coolhand server saved by `install` even when a client is stored on the machine; with no such variable it falls back to a stored client (`--client-id`). When Coolhand rejects the injected key (a 401), the run comment says it is the Paperclip secret that needs replacing (`coolhand login --scope private`, then `coolhand paperclip install` again), not a stored login. It sends the run token only to Paperclip and the Coolhand key only to Coolhand, never prints either, and removes both from any error text it prints or posts. The inherited-environment caveat under [Known limits](#known-limits) applies: it cannot tell a bound key from one exported in the shell that started Paperclip.

## Uninstall

```bash
coolhand paperclip install --uninstall [--company ID|NAME] [--dry-run]
```

Removes the routine's triggers, archives the routine (Paperclip has no routine delete), terminates the Coolhand agent and asks Paperclip to delete it, removes the key binding from the lead agent (if `--bind-key-to-lead` added one), deletes the secret, and removes `paperclip.json` (when it belongs to the install being removed). Only the routine and secret that install created are touched (see [Objects install did not create](#objects-install-did-not-create)); a same-named one it did not create is reported and left alone. Issues, the project and imported skills are left alone.


**The agent may stay in the company's agent list.** On Paperclip `2026.1023.0`, `DELETE /api/agents/<id>` on the terminated Coolhand agent fails with `500 Internal server error`. When the delete fails for any reason, uninstall does not treat it as a failure: it prints a warning with Paperclip's error, leaves the agent **terminated**, and exits 0. When install created the routine, uninstall has already removed its triggers and archived it, so nothing schedules the leftover agent. A later `install` ignores it and creates a fresh agent, so issues the old agent created stop matching (see [Which Paperclip issue belongs to which optimization](#which-paperclip-issue-belongs-to-which-optimization)). To clear the leftover entry, try removing it in Paperclip; that may hit the same error.

Separately, if Paperclip is still stopping the agent when uninstall's wait ends, uninstall says so (`terminating; not deleted yet`) and the agent can be deleted in Paperclip once it has stopped (if that delete fails too, see above).

## Version support

Paperclip has no API versioning, so the only compatibility check is its version from `GET /api/health`. This CLI was tested against `2026.1023.0`; anything else (older, newer, or a pre-release channel) stops with an error before any change unless you pass `--allow-untested-version`. The range is raised only after re-running the probes in the [Paperclip spike](https://github.com/Coolhand-Labs/coolhand-cli/pull/256) against the new version. The HTTP access lives in one module, `src/paperclip/client.ts`, which `paperclip heartbeat` also uses.

## Known limits

- **With `--bind-key-to-lead` the lead agent can read the key.** It is an LLM agent that can run commands, and the key can read everything for the client. Leave the flag off unless you want that.
- **The key is readable by the Paperclip host.** The private key is encrypted at rest, masked in run logs and injected only into the Coolhand agent, but the agent's process and anything running as the Paperclip server's user can read it. The local encrypted store keeps its master key beside the data; use an external secret provider for a shared server.
- **Do not rely on agent permission flags for isolation.** On the tested version they did not restrict what other agents could do.
- **The host environment is inherited.** A `COOLHAND_*` variable exported in the shell that started Paperclip is visible to every process agent. A `COOLHAND_PRIVATE_KEY` exported in the host user's shell startup files can also override the key `--bind-key-to-lead` binds, for a lead whose shell tool reads them, and a stored login on the host beats the bound key as well: see [Which key the lead really uses](#which-key-the-lead-really-uses).
- **Install never adds a workspace to the project.** See [Install](#install): the repository has to be attached before the lead can triage or implement.
- **Skills are statically scanned on import.** Paperclip skips a skill whose files contain patterns such as `bash -c`, `node -e`, `eval` or a `curl` piped to a shell. Install fails with Paperclip's reason instead of continuing without the skill.
- **Skill attachment depends on the lead agent's adapter.** Paperclip may report that an adapter does not support skill sync; install prints that warning.
- **Approval.** If the company requires board approval for new agents, approve the Coolhand agent in Paperclip before the routine can run.
- **Not yet covered:** a board key against an authenticated (non-`local_trusted`) deployment, Paperclip versions after `2026.1023.0`, and the full loop with a real coding agent were not tested. The heartbeat was run by Paperclip against a local `2026.1023.0` server with a stand-in Coolhand server (the agent-handoff API is not deployed yet); the 409 for a paused agent and the 429 write limit are covered by unit tests with a fake Paperclip, not by the live server.
