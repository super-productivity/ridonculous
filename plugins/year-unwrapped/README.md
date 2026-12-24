# Year Unwrapped

**Your year in tasks, as a pile of presents. Everything inside is true, unfortunately.**

Each present is from a part of your work life: Your Estimates, The Backlog, The Clock. Click one and it shakes, the lid flies off, and something looks out of the box. Every present you open lights a bulb on the fairy lights. After the last one you get a gift receipt for the whole year, with no task titles on it, to share as a screenshot or with **Copy as text**.

Sound is off until you press the speaker button: rustling paper, a popping lid, a bell that climbs one note per present, and a chattering receipt printer. All of it is synthesized (Web Audio, no recordings). With the system setting "reduce motion", presents open without animation and only the bells play.

| Present | What's inside | You get it when |
| --- | --- | --- |
| **The Biggest Lie** | the finished task that overran its estimate by the largest factor | a task without subtasks took at least 1.5 times its estimate and 15 minutes longer |
| **The Long Goodbye** | the finished task that waited longest between being added and done | one waited at least 7 days (repeating tasks don't count) |
| **The Black Hole** | the task with the most time tracked this year, finished or not | one has at least an hour |
| **Peak You** | the day you finished the most tasks | at least 3 in a day |
| **Groundhog Day** | the task you finished most often, matched by repeat setting or title | at least 5 times |
| **The Night Shift** | the task you ticked off latest at night | one between 10 PM and 4 AM |

A present only appears if your year has the data to make it true. People who never track time or set estimates can still get the other four. With several years of tasks you can pick the year; in January it starts with last year.

## Try it

Open [index.html](index.html) directly in a browser for the **standalone demo** with a made-up year.

To install it in Super Productivity, open **Settings → Plugins → Community** and pick Year Unwrapped from the community list. It is in there from the first version after 20.4.0. For older versions, or to install your own build, create a ZIP from this directory:

```sh
python3 -m zipfile -c year-unwrapped.zip manifest.json index.html icon.svg
```

Then choose **Install from file** on the same page (before 20.4.0: **Choose Plugin File** in **Settings → Plugins**), select the ZIP, confirm, and switch the plugin on. **Year Unwrapped** then has its own entry in the app's menu. There is no build step.

**Filming or presenting?** "Show a made-up year instead", below the presents, swaps in fictional tasks inside the real app.

For local development, use the repository's [real-app launcher](../../README.md#test-plugins-in-the-real-app):

```sh
npm run dev -- year-unwrapped /path/to/super-productivity
```

**Tested with the Super Productivity 20.4.0 and 20.0.0 web builds and the app's development version of 24 December 2026** (needs 20.0.0 or newer). Checked against the [official plugin guide](https://github.com/super-productivity/super-productivity/blob/master/docs/plugin-development.md) and [API types](https://github.com/super-productivity/super-productivity/blob/master/packages/plugin-api/src/types.ts).

## Data and privacy

The plugin reads your active and archived tasks and the current day when you open it. It never changes a task, stores nothing, and makes no network requests. **Copy as text** puts the receipt on your clipboard when you press it. Opened presents are wrapped again the next time you visit.

How it counts:

- Days follow Super Productivity's "start of next day" setting.
- Every finished task and subtask counts as one. A subtask finished in the same instant as its parent doesn't count again: that was one tick, and older app versions archived unfinished subtasks that way. "Won't do" tasks don't count; the receipt lists them as "Returned unopened".
- Tracked time is summed over top-level tasks, because a parent's time already includes its subtasks.
- Biggest Lie uses a task's whole tracked time, also when it started the year before. Black Hole only uses time tracked in the chosen year.

## Tests

From the repository root after `npm ci`:

```sh
node plugins/year-unwrapped/tests/browser.cjs                            # fake API and standalone demo
node plugins/year-unwrapped/tests/live.cjs /path/to/super-productivity   # real app: an imported archive of 690 tasks
```

Verified on 2026-12-24:

- **Browser test:** all six facts against tasks picked to trip up naive counting (subtask time, "Won't do", renamed repeating tasks, the day offset around New Year, restored tasks listed twice, HTML in titles), the receipt and that it holds no titles, switching years, too little data, failed and unanswered reads, focus and Escape, reduced motion, double clicks, quick keyboard use, untitled tasks, unwrapping and receipt starting on screen on phones, copying the receipt, sound staying off until asked for and rendering unclipped, no sideways scrolling from 240 to 1440px with very long titles, and that only the three reading methods are called.
- **Real app 20.4.0:** a backup with 690 archived tasks in both archive stores imported through Settings, ZIP install, all six presents and the receipt matching, light and dark theme, tasks unchanged afterwards, the made-up year and back, and a task ticked off in the normal list counted on the next visit. The live test also passes with 20.0.0 and the development version.
- **By eye:** every present in light, dark and at 360px, the unwrapping of one present frame by frame, and one in the app's Liquid Glass, Glass, Dracula, Cybr, Plainspace, Rainbow, Velvet and Arc themes.
- **Speed:** facts for a synthetic 41,000-task archive took 55 ms in desktop Chromium, not counting the time the app needs to hand the tasks over.
- **Not verified:** desktop and mobile apps, Safari and Firefox, screen readers, a real person's year, and how the sounds feel to a human ear.

## Known limitations

- English only, with US-style dates and times.
- **Compressed archives lose detail.** "Compress Archive" deletes subtasks, so fewer tasks count as finished, and a parent that still had an open subtask can turn up as a wildly exaggerated Biggest Lie. Up to Super Productivity 20.4.0 it also adds subtask time to parents that already include it: a parent with 2h becomes 4h, and The Black Hole and the time on the receipt show the doubled value. The plugin can't tell.
- If Super Productivity fails to load its archive, it tells plugins the archive is empty, so the year would look too quiet instead of showing an error.
- The view reads tasks once. Reopen it to include anything finished since.
- Finish times are when you ticked the box. Tick off yesterday's work at midnight and it becomes the Night Shift.

Video: not recorded yet. Suggested opening: "My to-do list wrapped my year. The first present was from my estimates."
