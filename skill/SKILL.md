---
name: theprodkit
description: Set up or continue a software project with theprodkit: idea, grilling, PRD, plain-words PRD, tasks, bugs, mockups and a live dashboard. Works in an empty folder or one with existing code. Use when asked to start, set up or adopt a project, or for /theprodkit.
---

# theprodkit

One flow for every project, empty or not. Assume no files exist.

## Steps

1. Run `theprodkit start`. The dashboard comes up (`theprodkit stop` turns it
   off). If the command is missing, say so and stop.
2. In the project folder run `theprodkit preview`. It writes nothing and lists
   what would be written. Run it exactly like that, with no redirects, and
   describe it as "Preview the files, writes nothing". Show the owner the list.
   Only after their yes, run `theprodkit init --yes`.
3. Read `.theprodkit/theprodkit.md` (the map) and the ground rules it names.
   They govern from here.
4. Find the idea. Look for an idea file, a README, notes and code. If there is
   nothing to go on, ask the owner for the idea in their own words, or for a
   file or folder that hints at it. Read only what is relevant.
5. Write the idea document. Mark your guesses as guesses.
6. Grill them: one question at a time, each with your recommended answer. Look
   up facts yourself; decisions are theirs.
7. When they confirm, write the PRD, the plain-words PRD, tasks, bugs and the
   dashboard file, where the map says. Show the draft before replacing any text
   the owner wrote.
   - Work that looks built in existing code is 🟡, never ✅, until you run a check.
8. Make mockups in `.theprodkit/design/`, check each against the requirements,
   show them and get approval.
9. Stop. No new code until the mockups are approved.

Never move or rename the owner's files. The map points at them.

## Dashboard file

Screens with empty lists stay hidden. Never invent entries. Paths are from the
project root.

```json
{
  "team":       [{ "name": "", "role": "" }],
  "decisions":  [{ "id": "D-001", "title": "", "status": "proposed|approved", "date": "YYYY-MM-DD", "link": "" }],
  "risks":      [{ "id": "R-001", "title": "", "severity": "low|medium|high", "mitigation": "", "owner": "" }],
  "designs":    [{ "title": "", "file": ".theprodkit/design/…", "revision": "", "status": "draft|approved", "date": "YYYY-MM-DD" }],
  "commercial": [{ "item": "", "value": "", "evidence": "" }],
  "tools":      [{ "name": "", "status": "proposed|configured|verified", "purpose": "" }]
}
```
