# theprodkit

**theprodkitmethod**: build products with coding agents in a fixed order, and watch every project on one dashboard.

Idea → questions → PRD → plain-words PRD → tasks → mockups → code.

## Install

Needs Node 22 or later and git. Not yet on npm; install from a clone:

```bash
git clone https://github.com/hariseldon84/theprodkit.git
npm install -g ./theprodkit
```

## Use

```bash
theprodkit start
```

The first start asks which port to use, offers to set up the folder you are in, and asks for other project folders. Then tell your agent, inside a project:

```
/theprodkit
```

It works in an empty folder or one with code. The agent asks for your idea (or reads the file you point to), questions you, writes the documents and stops at mockups until you approve them.

## What it writes

```
your-project/
  .theprodkit/        private: not in your project's git, has its own
    theprodkit.md     map of where each document is
    groundrules.md    rules your agent follows
    idea.md prd.md simpleprd.md tasks.md bugs.md commands.md
    dashboard.json    decisions, risks, designs, team, commercial, tools
    design/
```

- You see the list of files and confirm before anything is written. Nothing is overwritten.
- Documents you already have stay where they are; the map points to them.
- Three lines are added to `~/.claude/CLAUDE.md` and `~/.codex/AGENTS.md` so your agent loads the folder. No project file mentions the kit.
- `theprodkit share` commits the folder into the project for a team.

## Know before you rely on it

- There is **no remote backup**. Deleting the project folder deletes the documents.
- New git worktrees and cloud agents do not receive the private folder.
- The rules are instructions an agent reads; nothing can force it to obey them.
- Token use is shown for Claude Code only, and only token counts.

| Platform | Status |
|---|---|
| macOS with Claude Code | tested: command and dashboard |
| macOS with Codex | the skill loads; the full flow is untested |
| Cursor, Antigravity | untested |
| Linux, Windows | untested |

## Commands

| Command | Does |
|---|---|
| `theprodkit start [--port N]` | start the dashboard |
| `theprodkit stop` / `restart` / `status` | control it |
| `theprodkit preview [folder]` | list what set-up would write; writes nothing |
| `theprodkit init [folder] [--name N]` | set up a project |
| `theprodkit share [folder]` | commit `.theprodkit/` into the project |

The dashboard listens on this computer only. A sample project is in [examples/recipe-box](examples/recipe-box).

To uninstall: `npm uninstall -g theprodkit`. Your project folders stay.

## Licence

MIT. Inter font and Phosphor icons carry their own licences in `dashboard/public/assets`.
