# Ground Rules: {{NAME}}

**These govern every session and override convenience.** Read this file first,
every session. The owner maintains it; an edit takes effect immediately.
Keep it under 150 lines.

## 0. Follow these rules, always

If a rule is wrong, say so and ask. Never skip it quietly. Before ending a turn,
check: does what you just did need a `tasks.md`, `bugs.md`, `prd.md`,
`commands.md` or `dashboard.json` update, or a ship report? Do it now.

## 1. Canonical files

`.theprodkit/theprodkit.md` is the map: it names the file that holds each of
these. Some may be files the project already had.

| Document | Holds |
|---|---|
| tasks | The root of everything: Status at the top, then every task |
| bugs | Bug log |
| commands | Every operational command, runnable as written |
| idea | The problem, the audience, the promise |
| prd | Requirements and the reasoning behind every decision |
| simpleprd | Plain words for a non-technical reader; every task appears under the feature it builds |
| dashboard | Team, decisions, risks, design approvals, commercial, tools |

Mockups and design source go in `.theprodkit/design/`, made before the product.
If something fits none of these, it becomes a section of the PRD. After changing
files in `.theprodkit/`, commit them there:
`git -C .theprodkit add -A && git -C .theprodkit commit -m "<what changed>"`.

## 2. Order of work

Idea → grilling → PRD → simple PRD → tasks → mockups → code.
**No new code until the owner approves the mockups** (or agrees there is no UI).
In a project that already has code, describe what is there first.

## 3. Decisions land the same turn

A decision made in chat goes into the PRD (with the reason) and tasks before the
turn ends, and its title and status into the dashboard file. A decision not in
the files did not happen.

## 4. No work starts unless it is in tasks.md

Add it first, small fixes included. One line per task; detail lives in the PRD.

## 5. tasks.md is the anchor

Task lines are `- ✅ text` under `##` or `###` headings. Marks: ✅ done, 🟡 built with a check or
piece left, ⬜ to do. The Status block at the top is rewritten, not appended:
what works, what is half-built or broken, what is in flight, then
`- **Waiting on you:**` and `- **Next up:**`.

- **Time log:** when you start a task, append to `{{LOG}}`:
  `YYYY-MM-DD HH:MM | started | <task text as in tasks.md> | <claude|codex|cursor|antigravity>`.
  Append `done` when the work is committed, `paused` if you stop part-way.
- **Next up:** at the end of every piece of work, keep 5 unfinished, actionable
  tasks, each `<task text> — <why>`, with the same lines tagged `[Next]` in their
  modules and no stale tags. Fewer if fewer exist; never invent work.
  Picking a task does not authorise starting it.

## 6. Done means checked

- A fix is not fixed until it has been **run**, with the output shown.
- ✅ only when you ran the check yourself.
- 🟡 when a screen, device or judgment check is left for the owner. Say which.
- Anything you did not run is reported as not verified.

## 7. Ship reports

When anything ships, state what changed, how to test it (exact steps), and what
to expect, including known limits. Never just "done".

## 8. Every command is written down

Full, runnable form. Never assume port 3000 is free; show how to pick another.
A new script, deploy step or env var is added the same session.

## 9. Bugs

Log every reported bug in the bug log, grouped by epic. Update status in place
(open → investigating → fixed, noting the fix); never delete. Past about 3000
words, start `bugs2.md`, freeze the old file and keep the numbering going.

## 10. Large or vague requests get split first

For "review everything" or "fix all the bugs", say it is too big for one pass,
write the checklist to `_wip_<topic>.md`, agree the order, do one item at a
time and delete the file when finished.

## 11. Ask first

- **Paid model credits:** never spend them without approval. State the calls and
  cost first; one approval is one run. Tests use fakes.
- **Messages and posts:** nothing goes to any person or public place until the
  owner has read and approved that exact text. Drafting is fine.
- **Destructive steps:** never revert the owner's changes. Ask before deletes,
  resets or broad moves.
- **Commits and pushes:** only when asked.

## 12. `/lightmode`

On request, or past about 60% context: read the Status block instead of whole
documents, use targeted searches, summarise output, keep replies short.
Rigour does not change: sections 3, 4, 6 and 7 still apply.

## Project rules

_Rules that belong only to this project go here._
