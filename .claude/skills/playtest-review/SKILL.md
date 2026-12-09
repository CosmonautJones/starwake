---
name: playtest-review
description: Play-test Starwake in a real browser and review the result. Use after any change to gameplay, visuals, HUD or menus, before opening or merging a PR, or when asked to "playtest", "check the build" or "does it still play right".
---

# Playtest review

Code that compiles and sims that pass don't prove the game plays or looks right. This skill
runs the game in a browser, lets the autopilot fly, and then has you *look* at it.

## 1. Run the playtest

```bash
npm run playtest                     # title + race:corona + battle:driftyard (~2–4 min)
npm run playtest -- --all            # every course and arena (use before a release)
npm run playtest -- race:veil        # just what you changed
```

Pick scenarios that cover the change: a new course → that `race:<id>`; HUD or results →
one race and one battle; menu/title → `title`. Courses: corona, shatter, veil, braid, forks.
Arenas: driftyard, glacier.

First time on a machine: `npm install && npx playwright install chromium`.
In a sandbox without GPU, add `--quality=low --timescale=8` (software WebGL is slow; fps
numbers there mean nothing). On a real PC, `--headed` lets Travis watch the flight.

It writes `playtest-report/report.md`, `report.json` and screenshots. Exit code 1 = a FAIL.

## 2. Read the automatic checks

Open `playtest-report/report.md`. Each scenario has PASS / WARN / FAIL checks: boot,
version label, race starts, ship keeps moving, race/match finishes, results card fits,
browser errors.

- **FAIL**: a real break. Find the cause in the code before anything else.
- **WARN**: judge it. Use the `timeline` in `report.json` (progress, speed, hull, rank per
  second) to see what happened, e.g. when the ship was wrecked or stalled.

## 3. Look at every screenshot

Open each PNG listed in the report with the Read tool. Don't skip this; it's the point of the
skill. Judge each against Starwake's design goals:

| Goal | What to look for |
|---|---|
| Ships clearly visible | Player craft stands out from the background, tunnel and planets; not lost in bloom or dark areas |
| Clean look | No clutter: overlapping HUD pieces, stray debug text, z-fighting, objects poking through the HUD |
| Modern, curved UI | Panels, gauges and arcs consistent; nothing clipped, misaligned or overflowing its box |
| Readable HUD | Rank, lap/timer, speed, hull/shield and standings legible at a glance at 1280×720 |
| Sense of speed | Mid-race shots show streaks, wake and motion, not a static-looking scene |
| Epic space | Asteroids, hazards and set-pieces visible and inviting, not empty black |
| Results make sense | Rank, times, medals and XP consistent with each other and with the stats in the report |

Also compare scenarios with each other: same HUD element looking different between race and
battle, or a course that looks much emptier than the others, is worth a note.

## 4. Write the verdict

Replace the "Visual review" section at the bottom of `report.md` with:

```markdown
## Visual review
**Verdict:** ship it / fix first / needs Travis's eye

**Issues** (most important first)
- [screenshot file] what's wrong → likely cause (file:line if you found it) → suggested fix

**Looks good**
- one or two things that clearly work (so they don't get "fixed" later)
```

Only list issues you can see in a screenshot or the report's data. Say how confident you are
when it's a judgement call (e.g. "ship slightly hard to see against the orange planet — taste").

## 5. Report back

Give Travis: the verdict, the top issues, and the screenshot files that show them. If this was
for a PR, put the summary table and visual review in the PR description.

Then suggest at most two **lessons** this playtest taught (a recurring bug type, a check worth
automating in `tools/playtest.mjs`, a design rule). Don't save them anywhere yourself; Travis
decides whether they go into the Obsidian vault.

## Extending

New checks belong in `tools/playtest.mjs` when they can be measured from `window.__starwake`
(the App; `app.race.hud()` has the live race state) or the DOM. Keep judgement calls (taste,
readability, feel) in this skill. Debug URL params the playtest relies on: `?quick=race&track=ID`,
`?quick=battle&arena=ID`, `&autopilot=1`, `&timescale=N`. Don't remove them.
