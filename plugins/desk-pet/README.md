# Desk Pet

**Mochi floats in the corner of every Super Productivity page. Feed them by finishing things.**

Mochi is a little rice cake who starts in the bottom-right corner of the app, on every page (drag them wherever you like), and reacts to your real task data. Every finished task is a snack:

| Mochi is… | When |
| --- | --- |
| **hungry** | nothing finished yet today |
| **content** | some snacks today, but fewer than the daily goal (3) |
| **overjoyed** | daily goal reached (bouncing) |
| **grumpy** | 3+ open (not archived) tasks are past their due day or time, and the goal isn't reached yet |
| **sulking** | nothing finished for 4+ days: Mochi melts into a puddle under a rain cloud |

So a day can always end well, however long the overdue list is, and a weekend off doesn't make for a sulky Monday. Tasks marked "Won't do" don't count.

Mochi squishes gently, and their shape shows the mood: tall and sparkly when overjoyed, squat and steaming when grumpy, melted flat when sulking. Finishing a task makes them munch, say "Nom nom!" and show a little "+1". Mochi's dusted base takes on the theme's main colour, and the speech bubble follows the app's light, dark or custom theme.

- **Hover** Mochi for their mood, today's snacks and a bar towards the daily goal. The bubble also pops up by itself when they eat or their mood changes.
- **Click** them, or focus them and press Enter or Space, to pet them. A sulking Mochi only gives you a broken heart.
- **Drag** them anywhere, or focus them and use the arrow keys. The spot is remembered relative to the nearest edges, so Mochi keeps their corner when the window changes size.
- **The paw button** in the app header hides or shows them.

Mochi never dies: the mood is worked out fresh from your tasks every time, so you can neglect them for a week and come back to make the video.

## Mochi's settings

Open them with the gear next to Desk Pet in **Settings → Plugins → Community**, or right-click Mochi. They sync with your other devices.

- **Snacks per day** until Mochi is overjoyed.
- **Snacks per finished task**, separately for tasks without a priority and with low (`p3`), medium (`p2`) or high (`p1`) priority. 0 means Mochi ignores those tasks.
- **Habits**: pick which ones feed Mochi. A picked habit counts once a day, like a task without a priority, as soon as it has any progress that day. Mochi can't tell a habit you're building from one you're trying to avoid, or see its target, so nothing is picked for you.
- **Overdue tasks make Mochi grumpy**: turn it off if you keep overdue tasks on purpose.

## What it touches

The plugin **only reads** tasks (active and archived), the current day and, if you pick habits, their daily counts. It never changes your tasks and makes no network requests. It stores its settings in Super Productivity's synced plugin data, and the hide/show choice and Mochi's spot in this browser's local storage.

**Playground hack:** Super Productivity has no official way for a plugin to put something on every page, so Desk Pet adds its own element to the app page (in an isolated shadow root, so styles don't leak either way) and removes it when the plugin is disabled. A future app update could break or hide it. Mochi sits above the page but below dialogs, and above the button bar on phones; only Mochi itself catches clicks, so the bubble never blocks the app, but Mochi can cover whatever is underneath them (move them or hide them with the paw button). Days follow Super Productivity's "start of next day" setting, and tasks archived by Finish Day still count as today's snacks.

## Try it

Open [demo.html](demo.html) directly in a browser for the **standalone demo**: it runs the real plugin code with pretend tasks. Pick a scenario (hungry, content, overjoyed, grumpy, ignored for a week), press "Finish a demo task" to feed Mochi, and right-click them to try the settings.

To install it in Super Productivity, open **Settings → Plugins → Community** and pick Desk Pet from the community list. To install your own build instead, create a ZIP from this plugin directory:

```sh
python3 -m zipfile -c desk-pet.zip manifest.json plugin.js icon.svg
```

Then choose **Install from file** on the same page (before 20.4.0: **Choose Plugin File** in **Settings → Plugins**), select the ZIP, confirm, and switch the plugin on. No build step: the whole plugin is `plugin.js`.

For local development, use the repository's [real-app launcher](../../README.md#test-plugins-in-the-real-app):

```sh
npm run dev -- desk-pet /path/to/super-productivity
```

Tests (from the repository root after `npm ci`):

```sh
node plugins/desk-pet/tests/browser.cjs                            # fake API: moods, settings, habits, moving, errors, hide/unload, demo
node plugins/desk-pet/tests/live.cjs /path/to/super-productivity   # real app: install, feeding, settings, light/dark, dragging, hide, disable
```

**Tested with the Super Productivity 20.4.0 and 20.0.0 web builds** (needs 20.0.0 or newer). Checked against the [official plugin guide](https://github.com/super-productivity/super-productivity/blob/master/docs/plugin-development.md) and [API types](https://github.com/super-productivity/super-productivity/blob/master/packages/plugin-api/src/types.ts).

## What was verified

- **Browser test with a fake API:** every mood and threshold, overdue by day and by time, the start-of-next-day offset, Finish Day archiving, tasks archived on another device, restored tasks counted once, snacks by priority, picked habits, broken saved settings, the settings dialog (save, cancel, failed save, changes synced from elsewhere without a fake "Nom nom!"), petting, dragging by mouse and touch, arrow keys, keeping the distance to the edges on resize, staying above the phone button bar, error display and recovery, no pile-up of retries during an outage, the hide button, cleanup on unload, and a second load replacing the first copy, without a second paw button.
- **Real app 20.4.0:** installs from the ZIP, stays on every page, starts hungry, is fed by a task ticked in the normal task list, by a habit ticked in the header, and by a high-priority task worth 2 snacks; settings from the gear and by right-click, kept after a reload; snacks kept after a real Finish Day; dragging remembered across a reload; hide button; removal when disabled. Screenshots checked by eye (not asserted): light, dark, phone size, and the app's Liquid Glass, Glass and Plainspace themes. The live test also passes with 20.0.0.
- **Not verified:** two devices syncing for real, days of real sulking, native desktop and mobile apps, Firefox and Safari, screen readers.

## Known limitations

- English only. Mochi's name is fixed, and so are 3 overdue tasks for grumpy and 4 days for sulking.
- Every finished subtask counts as a snack, so splitting tasks feeds Mochi faster. Consider it a feature.
- Habits ticked on another device only show up with the next task change or within a minute.
- Installing Desk Pet right after the app started could show **two paw buttons** in Super Productivity 20.0.0 until the next reload (there's still one Mochi, and both buttons work). This didn't happen with 20.4.0.
- Mochi re-reads tasks once a minute so a due time passing shows up; between those checks, a newly overdue task can take up to a minute to make them grumpy.

Video: not recorded yet. Suggested opening: "I ignored my to-do list for a week. My pet noticed."
