# Procrastination Cat Court

**The task is on trial. Your worth is not.**

Bring the task you keep avoiding before Justice Later, a round ginger cat in a powdered wig. Prosecutor Pounce reads out the evidence ("Missed its court date 3 weeks ago"), you say what is holding you back, the cats argue about it in miaus, and you choose a ruling: make a beginning, reduce the sentence, or dismiss the case. The prosecutor argues against the intimidating task, never against you.

## A day in court

1. **Choose a case.** The docket lists your unfinished main tasks, the longest avoided first: overdue ones by date, then the rest by age, and tasks planned for a later day last. Nothing is chosen for you.
2. **Make your defense.** "It's too big", "It's a bit of a fog", "I just don't feel like it" or "It may not matter now". The court recommends a ruling, and you have the final say.
3. **Rule kindly.**

| Ruling | What happens in Super Productivity |
| --- | --- |
| **Make a beginning** | The task's timer starts, or that of its first open subtask. It replaces a running timer and never stops by itself; five minutes is an invitation. |
| **Close the case** (instead, once every subtask is done) | The task is marked as done. |
| **Reduce the sentence** | You name one small step. It becomes a subtask with a 5-minute estimate, and you can start its timer right away. |
| **Dismiss the case** | Nothing. The court just stops bringing it up. You can reopen it from **Dismissed** any time. |

Then the cats curl up on their cushions and quietly root for you. The court remembers the case it started: come back later, or finish the task anywhere in the app, and it asks for the next move or, when the whole task is done, celebrates with you. **I did it! Mark it done** does the same from the court.

Both cats accept head scratches (click, tap, or Enter), and Pounce has a little trouble with people who keep changing their mind. Sound starts switched off; the speaker turns on meows, purrs and the gavel. The pause button stops all animation, and so does "reduce motion" in your system settings.

## What it touches

- **Reads** your tasks and the current day.
- **Changes tasks only when you press a button that says so:** starting a timer, adding a small step, marking a step or task as done. It never deletes or reschedules anything.
- **A first subtask changes the numbers of its task,** and the court tells you before you add one. Super Productivity adds up the times of a task's steps, so the task's own estimate is replaced by the step's five minutes, and time tracked so far moves to the step. Its five minutes come on top of that.
- **Stores** the dismissed cases and the one it started last (task IDs only) in Super Productivity's synced plugin data. Your sound and animation choices stay on this device.
- **Sends nothing:** no network requests, no remote assets. The sounds are synthesized on the spot.

Before each ruling the court reads the task again, so a task that was finished, moved, deleted or dismissed somewhere else gets no ruling. If saving or starting fails, it says so and nothing is retried on its own. Saved data that can't be read is never overwritten.

## Try it

Open [index.html](index.html) directly in a browser for a **standalone demo** with five sample tasks. It never touches real tasks.

To install it in Super Productivity, open **Settings → Plugins → Community** and pick Cat Court from the community list. To install your own build instead, create a ZIP from this directory:

```sh
python3 -m zipfile -c procrastination-court.zip manifest.json index.html icon.svg
```

Then choose **Install from file** on the same page (before 20.4.0: **Choose Plugin File** in **Settings → Plugins**), select the ZIP, confirm, and switch the plugin on. **Cat Court** then has its own entry in the app's menu. There is no build step.

For local development, use the repository's [real-app launcher](../../README.md#test-plugins-in-the-real-app):

```sh
npm run dev -- procrastination-court /path/to/super-productivity
```

Tests (from the repository root after `npm ci`):

```sh
node plugins/procrastination-court/tests/browser.cjs                            # fake app: all of the above, 8 sizes, demo
node plugins/procrastination-court/tests/live.cjs /path/to/super-productivity   # real app: three cases
```

**Tested with the Super Productivity 20.4.0 and 20.0.0 web builds and the app's development version of 24 December 2026** (needs 20.0.0 or newer). Checked against the [official plugin guide](https://github.com/super-productivity/super-productivity/blob/master/docs/plugin-development.md) and [API types](https://github.com/super-productivity/super-productivity/blob/master/packages/plugin-api/src/types.ts).

## What was verified

- **Browser test with a fake app:** order, dates and numbers of the docket, also after midnight; search and keyboard; all rulings with and without subtasks; what the court says about estimates and tracked time; finishing a step or the whole task from the court, in the app, or while the court is closed; "Won't do"; dismissing and reopening; tasks changed or dismissed elsewhere; another device starting a different case; failed and slow reads and writes, unreadable saved data; live changes that keep drafts and the keyboard position; HTML in titles; the cats' conversation, and muting it at once; remembered sound and animation choices; no animation at all when paused or with reduced motion; and at 8 sizes (280–1280 px, very long titles) that everything fits.
- **Real app 20.4.0:** installs from the ZIP, puts the longest overdue task first, adds a small step (the app then shows the numbers the court announced), starts and finishes steps with the app's own timer, resumes the case after leaving the court, closes it, and keeps a dismissal across a reload. Screenshots checked by eye (not asserted): light, dark, phone size, and the app's Liquid Glass, Glass, Dracula, Cybr and Rainbow themes. The live test also passes with 20.0.0 and the development version, whose nested subtasks count as ordinary steps.
- **Sound:** the tests check that every sound is audible, never clips and ends in silence, and write them to `procrastination-court-sounds.wav` in the system's temporary directory. Nobody has *listened* to them yet. They were tuned with two audio recognition models, which hear a cat, a purr and a knock on wood. The sneeze is the least convincing of them.
- **Not verified:** two devices syncing for real, native desktop and mobile apps, Firefox and Safari, screen readers.

## Known limitations

- English only.
- Only main tasks get their own case; subtasks are the steps of theirs.
- An unfinished defense or step draft is lost when you leave the court.
- If two devices change the docket at the same time, the last change wins.
- The app can't tell plugins which task is running, so a resumed case always offers to start the timer again.
- Case numbers are positions in the current list, not permanent.

Video: not recorded yet. Suggested opening: "I took my to-do list to court. The judge was a cat."
