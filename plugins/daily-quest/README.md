# Daily Quest

**A little courage for today: an adventure map with one challenge, a small boost before it, and a proper break after it.**

The path has three stops: a **Buff** (something small that helps you begin), the **Final boss** (the task you've been avoiding) and **Recovery**. The boss's subtasks become steps along the trail, a small adventurer walks it as you get things done, and an optional side path holds things that can wait. Inspired by the desktop and mobile mockups supplied for this experiment.

Nothing is chosen for you. There are no streaks, points or punishments either: showing up is enough.

## The map

Each stop shows its state: dashed (nothing chosen), outlined (chosen), filled with a pulse (its task is running), green with a check (done today). Click a stop to open its card. Close the card with ×, Escape, or a click on the map.

- **Final boss:** pick an unfinished task from a searchable list (today's and overdue tasks come first). The main button always offers the next move:
  - *Without subtasks:* **Face the boss** starts the task's timer in Super Productivity, then **Defeat the boss** marks the task done.
  - *With subtasks:* **Take the next step** starts the first open subtask and **Clear this step** marks it done, until every step is cleared and **Defeat the boss** is left. You can also start any step from the list. The trail shows up to six steps around the next open one; the card lists them all.
  - Every start counts as an attempt, across days. Getting back up is part of the story.
- **Buff and Recovery:** pick a suggestion or write your own (up to 100 characters), then check it off once a day. They are reminders, not tasks. **Take a breather** also stops a running task timer, and says so before you press it. A buff leaves the timer alone.
- **Side quests:** a stash for tasks that can wait. Start and finish them from their card, or remove them with ×, which only takes them off the map. They never count as attempts. Tasks with subtasks can't be side quests; choosing one as the boss moves its subtasks out of the stash.
- **A new day:** a boss or side quest finished on an earlier day leaves the map, unfinished ones carry over, and Buff and Recovery can be checked off again. Days follow Super Productivity's "start of next day" setting.

The map keeps up with the app while it is open: tasks finished, renamed, deleted or archived anywhere show up by themselves, and so does a map changed on another device. A task marked "Won't do" just leaves the map, without a victory.

## What it touches

- **Reads** your tasks and the current day.
- **Changes tasks only when you press a button that says so:** starting a task's timer, stopping it (**Take a breather**), and marking a task done (**Clear this step**, **Finish**, **Defeat the boss**). It never creates or deletes tasks.
- **Stores** your choices, check-ins and attempt counts in Super Productivity's synced plugin data.
- **Sends nothing:** no network requests, no remote assets.

`index.html` is the map. The tiny `plugin.js` runs in the background and only remembers which task is running, because the plugin API reports changes of the running task but not the running task itself. That way the map knows when you come back to it.

## Try it

Open [index.html](index.html) directly in a browser for a **standalone demo** with sample tasks. It never touches real tasks. The UI kit comes from Super Productivity, so controls look plainer there than in the app.

To install it in Super Productivity, open **Settings → Plugins → Community** and pick Daily Quest from the community list. To install your own build instead, create a ZIP from this directory:

```sh
python3 -m zipfile -c daily-quest.zip manifest.json index.html plugin.js icon.svg
```

Then choose **Install from file** on the same page (before 20.4.0: **Choose Plugin File** in **Settings → Plugins**), select the ZIP, confirm, and switch the plugin on. **Daily Quest** then has its own entry in the app's menu. There is no build step.

For local development, use the repository's [real-app launcher](../../README.md#test-plugins-in-the-real-app):

```sh
npm run dev -- daily-quest /path/to/super-productivity
```

Tests (from the repository root after `npm ci`):

```sh
node plugins/daily-quest/tests/browser.cjs                            # fake app: all of the above, 15 sizes, demo
node plugins/daily-quest/tests/live.cjs /path/to/super-productivity   # real app: a whole day on the map
```

**Tested with the Super Productivity 20.4.0 and 20.0.0 web builds and the app's development version of 24 December 2026** (needs 20.0.0 or newer). Checked against the [official plugin guide](https://github.com/super-productivity/super-productivity/blob/master/docs/plugin-development.md) and [API types](https://github.com/super-productivity/super-productivity/blob/master/packages/plugin-api/src/types.ts).

## What was verified

- **Browser test with a fake app and the real `plugin.js`:** the empty start; searching and choosing by keyboard; rituals, custom text and safe rendering of it; the whole boss loop with and without subtasks; attempts; side quests; the break stopping the timer; days that start after midnight; tasks planned by time; quests finished on earlier days; saved data from v0.1 to v0.3; live changes that neither rebuild the card nor steal the keyboard; changes from another device; "Won't do"; failed loading, saving and starting; unreadable saved data; and at 15 sizes (240–1440 px, long titles) that stops, card and picker fit, that nothing grows through a stop, and that the trail crosses the river on a bridge; and that everything stays solid in themes with see-through colours.
- **Real app 20.4.0:** installs from the ZIP, takes a boss with steps from the first step to victory with the app's own timer, still knows the running task after leaving the map, stops the timer for a break, finishes a side quest with a planned time, and keeps the day after a reload. Screenshots checked by eye (not asserted): light, dark, phone size, and the app's Liquid Glass, Glass, Dracula, Cybr, Plainspace, Rainbow, Velvet and Arc themes. The live test also passes with 20.0.0 and the development version, whose nested subtasks show up as ordinary steps.
- **Not verified:** two devices syncing for real, native desktop and mobile apps, Firefox and Safari, screen readers.

## Known limitations

- English only.
- A task that was already running when the plugin was switched on shows as running only after the next start or stop.
- If two devices change the map at the same time, the last change wins.
- Long titles are cut to one line on the map. The card shows more and the picker shows everything. On narrow screens the card can hang below the map and cover other stops while it is open.
- Attempts count starts from the map, not starts elsewhere in the app. If the timer starts but the attempt can't be saved, the timer keeps running and a message says so.
- If the saved map can't be read, it starts empty, and the next choice replaces the old data. Your tasks are not affected.

Video: not recorded yet. Suggested moment: the last step turning green, and the adventurer walking past the boss to the campfire.
