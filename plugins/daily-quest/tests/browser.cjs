// Opens the map with a fake Super Productivity (and the real plugin.js) and plays through it.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const url = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
const pluginJs = fs.readFileSync(path.resolve(__dirname, '../plugin.js'), 'utf8');
const shot = name => path.join(os.tmpdir(), `daily-quest-${name}.png`);
const roles = ['buff', 'boss', 'recovery', 'side'];
const DAY = 86400000;
const dayStr = (time = Date.now()) => { const d = new Date(time); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const task = (id, title, extra = {}) => ({ id, title, isDone: false, ...extra });
const saved = extra => JSON.stringify({ version: 3, ...extra });

/** A page showing the map. In it, `fx` is the fake app: its tasks and saved map, what it was asked to do, and switches to make it fail. */
async function open(browser, errors, { tasks = [], state = null, today = dayStr(), offset = 0, running = null, fail = {}, viewport = { width: 1300, height: 950 }, touch = false, clock = false, css = '' } = {}) {
  const page = await browser.newPage({ viewport, hasTouch: touch, isMobile: touch });
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => errors.push(error.message));
  if (clock) await page.clock.install();
  await page.addInitScript(({ pluginJs, ...fixture }) => {
    const hooks = {}, find = id => fx.tasks.find(item => item.id === id);
    let answer;
    window.fx = {
      ...fixture, tracked: [], stopped: 0, updates: [], gate: null,
      fire: (name, payload) => (hooks[name] || []).forEach(react => react(payload)),
      track: id => { const previous = find(fx.running) || null; fx.running = id; fx.fire('currentTaskChange', { current: find(id) || null, previous }); },
      map: () => JSON.parse(fx.state),
    };
    const registerHook = async (name, react) => { (hooks[name] ||= []).push(react); };
    new Function('PluginAPI', pluginJs)({ Hooks: { CURRENT_TASK_CHANGE: 'currentTaskChange' }, registerHook, onMessage: handler => { answer = handler; } });
    if (fx.running) fx.track(fx.running);
    // The host passes messages between the map and plugin.js.
    window.addEventListener('message', async ({ data }) => { if (data.type === 'PLUGIN_MESSAGE') window.postMessage({ type: 'PLUGIN_MESSAGE_RESPONSE', messageId: data.messageId, result: await answer(data.message) }); });
    window.PluginAPI = {
      registerHook,
      // A snapshot from when it was asked for, like a real round trip that started before a change.
      getTasks: async () => { if (fx.fail.load) throw Error('Not ready'); const copy = structuredClone(fx.tasks); await fx.gate; return copy; },
      getDayContext: async () => ({ todayStr: fx.today, startOfNextDayDiffMs: fx.offset }),
      loadSyncedData: async () => fx.state,
      persistDataSynced: async value => { if (fx.fail.save) throw Error('Save failed'); fx.state = value; fx.fire('persistedDataChanged'); },
      startTracking: async id => { if (fx.fail.track || find(id).isDone) throw Error('Cannot track'); fx.tracked.push(id); fx.track(id); },
      stopTracking: async () => { fx.stopped++; fx.track(null); },
      updateTask: async (id, changes) => { fx.updates.push([id, changes]); Object.assign(find(id), changes, { doneOn: Date.now() }); if (fx.running === id) fx.track(null); fx.fire('dataChanged'); },
    };
  }, { pluginJs, tasks, state, today, offset, running, fail });
  await page.goto(url);
  if (css) await page.addStyleTag({ content: css });
  if (!fail.load) await page.locator('#node-boss:enabled').waitFor();
  // The card overlays the map and may cover other stops, so close it before switching.
  const show = async role => {
    if (await page.locator('#node-' + role).getAttribute('aria-expanded') === 'true') return;
    if (await page.locator('#panel').isVisible()) await page.locator('#close-detail').click();
    await page.locator('#node-' + role).click();
    await page.locator('#detail').waitFor();
  };
  return {
    page, show,
    pick: async role => { await show(role); await page.locator('#choice').click(); await page.locator('#picker').waitFor(); },
    picked: () => page.locator('#picker').waitFor({ state: 'hidden' }),
    press: label => page.locator('#act', { hasText: label }).click(),
    button: label => page.locator('#act', { hasText: label }).waitFor(),
    says: text => page.locator('#status.shown', { hasText: text }).waitFor(),
    status: (role, status) => page.locator(`#node-${role}[data-status=${status}]`).waitFor(),
    options: () => page.locator('#task-choice [role=option]').evaluateAll(list => list.map(option => [...option.querySelectorAll('.option-text > span')].map(span => span.textContent).join(' | '))),
  };
}

/** An empty map, the searchable task picker, rituals and closing the card. */
async function choosing(browser, errors) {
  const { page, show, pick, picked, press, button } = await open(browser, errors, {
    tasks: [task('a', 'Untangle the sync architecture'), task('b', 'Review one small PR', { dueDay: dayStr(), timeEstimate: 900000 }), task('parent', 'Parent task', { subTaskIds: ['a'] }), task('done', 'Finished task', { isDone: true })],
  });
  // Nothing is pre-selected; the map shows stops and the detail card only appears on demand.
  await page.locator('#progress').getByText('Pick a stop').waitFor();
  for (const role of roles) assert.equal(await page.locator('#node-' + role).getAttribute('data-status'), 'empty', role);
  assert.equal(await page.locator('#detail').isVisible(), false);
  assert.equal(await page.locator('.trails path').count(), 3);
  // Only the main path is numbered; side quests are an optional branch.
  assert.deepEqual(await page.locator('.stops li:not([data-role=side]) .step').allTextContents(), ['1', '2', '3']);
  assert.equal(await page.locator('#node-side .step').isVisible(), false);
  await show('boss');
  assert.equal(await page.locator('#choice').textContent(), 'Choose your challengeChoose ›');
  assert.equal(await page.locator('#act').isVisible(), false);

  // Searchable task selector: filtering, highlighting, keyboard choice.
  await pick('boss');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'task-search');
  // Nothing looks pre-chosen: no option is highlighted until the person types or uses the arrows.
  assert.equal(await page.locator('#task-search').getAttribute('aria-activedescendant'), null);
  assert.equal(await page.locator('#task-choice [aria-selected=true]').count(), 0);
  assert.equal(await page.locator('#task-choice [role=option]').count(), 3);
  assert.equal(await page.locator('#save').isVisible(), false);
  await page.locator('#task-search').fill('zzz');
  await page.locator('#task-empty').getByText('No tasks match “zzz”.').waitFor();
  await page.locator('#task-search').fill('SYNC arch');
  assert.equal(await page.locator('#task-choice [role=option]').count(), 1);
  assert.deepEqual(await page.locator('#task-choice mark').allTextContents(), ['sync', 'arch']);
  await page.locator('#task-search').fill('');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.locator('#task-search').getAttribute('aria-activedescendant'), 'task-option-1');
  await page.keyboard.press('Enter');
  await picked();
  assert.equal(await page.evaluate(() => fx.map().boss), 'a');
  assert.deepEqual(await page.evaluate(() => fx.tracked), [], 'choosing does not start anything');
  assert.equal(await page.locator('#node-boss').getAttribute('data-status'), 'chosen');

  // Rituals: suggestions, check-in, custom text resets the check-in.
  await pick('buff');
  await page.getByRole('button', { name: 'Put on a focus playlist', exact: true }).click();
  await picked();
  assert.equal(await page.evaluate(() => fx.map().buff), 'Put on a focus playlist');
  await press('Buff acquired');
  await button('Done for today ✓');
  assert.equal(await page.locator('#node-buff').getAttribute('data-status'), 'complete');
  assert.equal(await page.locator('.trails path.done').count(), 1);
  await pick('buff');
  await page.locator('#ritual').fill('   ');
  await page.locator('#save').click();
  await page.locator('#picker-error').getByText('Add a little something for yourself first.').waitFor();
  await page.locator('#ritual').fill('Light a candle and play jazz');
  await page.locator('#save').click();
  await picked();
  assert.equal(await page.evaluate(() => fx.map().buff), 'Light a candle and play jazz');
  await button('Buff acquired');
  await pick('recovery');
  await page.locator('#ritual').fill('<img src=x onerror=alert(1)>');
  await page.locator('#save').click();
  await picked();
  assert.equal(await page.locator('#node-recovery .stop-value').textContent(), '<img src=x onerror=alert(1)>');
  assert.equal(await page.locator('img').count(), 0);

  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#panel').isVisible(), false);
  await show('side');
  await page.locator('.map').click({ position: { x: 5, y: 5 } });
  assert.equal(await page.locator('#panel').isVisible(), false, 'clicking the map closes the card');

  // Closing the card while the picker still loads its tasks is no error.
  const hasty = await open(browser, errors, { tasks: [task('a', 'Boss')] });
  await hasty.show('boss');
  await hasty.page.evaluate(() => { fx.gate = new Promise(resolve => { fx.open = resolve; }); });
  await hasty.page.locator('#choice').click();
  await hasty.page.keyboard.press('Escape');
  await hasty.page.evaluate(async () => { fx.open(); while (busy) await new Promise(resolve => setTimeout(resolve)); });
  assert.deepEqual(await hasty.page.evaluate(() => [$('picker').open, $('status').className]), [false, '']);

  // Hints about keys are for people with a keyboard.
  for (const touch of [false, true]) {
    const picker = await open(browser, errors, { tasks: [task('a', 'Boss')], touch });
    await picker.pick('boss');
    assert.equal(await picker.page.locator('#task-count').textContent(), touch ? '1 task' : '1 task · type to filter, ↑↓ to move, Enter to choose');
  }
}

/** A boss without subtasks: face it, defeat it. Choosing alone and failures change nothing. */
async function facingTheBoss(browser, errors) {
  const { page, show, press, button, says, status } = await open(browser, errors, { tasks: [task('a', 'Untangle the sync architecture')], state: saved({ boss: 'a', attempts: { a: 2, gone: 5 } }), clock: true });
  await show('boss');
  await page.locator('#attempts').getByText('2 attempts · Still standing').waitFor();
  await page.evaluate(() => { fx.fail.track = true; });
  await press('Face the boss');
  await says('That did not work. Please try again.');
  await page.clock.runFor(30000);
  assert.equal(await page.locator('#status').getAttribute('class'), 'shown error', 'an error stays until it is dismissed');
  await page.getByRole('button', { name: 'Dismiss message' }).click();
  assert.equal(await page.locator('#status.shown').count(), 0);

  await page.evaluate(() => { fx.fail.track = false; });
  await page.locator('#act').focus();
  await page.keyboard.press('Enter');
  await button('Defeat the boss');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'act', 'the keyboard stays on the button');
  assert.deepEqual(await page.evaluate(() => fx.tracked), ['a']);
  assert.deepEqual(await page.evaluate(() => fx.map().attempts), { a: 3 }, 'attempts at tasks that are gone are forgotten');
  assert.equal(await page.locator('#attempts').textContent(), '▶ Adventuring now · 3 attempts');
  await status('boss', 'active');
  await says('Your adventure has begun.');
  await page.clock.runFor(7000);
  assert.equal(await page.locator('#status.shown').count(), 0, 'good news leaves by itself');

  await press('Defeat the boss');
  await button('Boss defeated ✓');
  await says('Victory!');
  assert.deepEqual(await page.evaluate(() => fx.updates), [['a', { isDone: true }]]);
  assert.equal(await page.locator('#node-boss').evaluate(node => node.classList.contains('victory')), true, 'defeating the boss celebrates');
  await page.locator('#attempts').getByText('Victory. You showed up.').waitFor();

  // The attempt save can fail after the timer started; the person is told so.
  const unsaved = await open(browser, errors, { tasks: [task('Q', 'Solo boss')], state: saved({ boss: 'Q' }), fail: { save: true } });
  await unsaved.show('boss');
  await unsaved.press('Face the boss');
  await unsaved.says('Task started, but the attempt could not be saved.');

  // A boss that was already done when the map opened does not celebrate again.
  const doneToday = await open(browser, errors, { tasks: [task('B', 'Beaten', { isDone: true, doneOn: Date.now() })], state: saved({ boss: 'B' }) });
  await doneToday.status('boss', 'complete');
  assert.equal(await doneToday.page.locator('#node-boss').evaluate(node => node.classList.contains('victory')), false);
}

/** A boss with subtasks: they become waypoints, and the main button walks through them one by one. */
async function steps(browser, errors) {
  const { page, press, button, says } = await open(browser, errors, {
    tasks: [task('P', 'Release 19.2', { subTaskIds: ['s1', 's2', 'gone', 'dropped'] }), task('s1', 'Write release notes', { parentId: 'P' }), task('s2', 'Tag and publish', { parentId: 'P' }), task('dropped', 'Send a fax', { parentId: 'P', isDone: true, doneOn: 5, wontDoOn: 5 })],
    state: saved({ boss: 'P' }),
  });
  const hero = () => page.locator('.hero').evaluate(element => parseFloat(element.style.offsetDistance));
  const waypoints = () => page.locator('.waypoint').evaluateAll(dots => dots.map(dot => [dot.title, dot.dataset.status]));
  assert.deepEqual(await waypoints(), [['Write release notes', 'next'], ['Tag and publish', 'open']], 'missing and dropped subtasks are skipped');
  assert.equal(await page.locator('.trails path').count(), 5);
  const start = await hero();
  await page.locator('.waypoint').first().click();
  await page.locator('#steps-summary').getByText('0 of 2 steps cleared', { exact: false }).waitFor();
  await press('Take the next step');
  await button('Clear this step');
  await page.getByRole('button', { name: 'Running: Write release notes' }).waitFor();
  assert.deepEqual(await waypoints(), [['Write release notes', 'active'], ['Tag and publish', 'open']]);
  const first = await hero();
  assert.ok(first > start, 'the adventurer walks to the step');
  await press('Clear this step');
  await says('Step cleared. 1 to go.');
  assert.equal(await page.evaluate(() => $('status').offsetTop + $('status').offsetHeight <= $('panel').getBoundingClientRect().top), true, 'the message leaves the card uncovered');
  await page.locator('#steps-summary').getByText('1 of 2 steps cleared', { exact: false }).waitFor();
  assert.equal(await page.locator('.trails path.done').count(), 1, 'the trail fills in up to the cleared step');
  // Any step can be started from the list.
  await page.getByRole('button', { name: 'Start step: Tag and publish' }).click();
  await button('Clear this step');
  assert.ok(await hero() > first);
  assert.deepEqual(await page.evaluate(() => [fx.tracked, fx.map().attempts]), [['s1', 's2'], { P: 2 }], 'steps count as boss attempts');
  await press('Clear this step');
  await says('The boss is all yours.');

  // The button never does more than it says: a step that appeared meanwhile is not skipped by accident.
  await page.evaluate(() => { fx.tasks[0].subTaskIds.push('s3'); fx.tasks.push({ id: 's3', title: 'Write a changelog', parentId: 'P', isDone: false }); });
  await press('Defeat the boss');
  await says('Your quest changed in the meantime.');
  assert.equal(await page.evaluate(() => fx.tasks[0].isDone), false);
  await press('Take the next step');
  await press('Clear this step');
  await press('Defeat the boss');
  await button('Boss defeated ✓');
  assert.deepEqual(await page.evaluate(() => fx.updates.map(([id]) => id)), ['s1', 's2', 's3', 'P']);
  assert.equal(await page.locator('.trails path.done').count(), 4);
}

/** Side quests: an optional list next to the main path. */
async function sideQuests(browser, errors) {
  const { page, show, pick, picked, says, status, options } = await open(browser, errors, {
    tasks: [task('a', 'Untangle the sync architecture'), task('b', 'Review one small PR'), task('P', 'Parent', { subTaskIds: ['s'] }), task('s', 'Stashed step', { parentId: 'P' })],
    state: saved({ boss: 'a' }),
  });
  await pick('side');
  assert.deepEqual(await options(), ['Review one small PR', 'Stashed step | Subtask of Parent'], 'the boss and tasks with subtasks are left out');
  await page.locator('#task-choice [role=option]').first().click();
  await picked();
  assert.equal(await page.locator('#node-side .stop-value').textContent(), '1 waiting');
  assert.equal(await page.locator('#act').isVisible(), false, 'side quests are never a required action');
  await page.getByRole('button', { name: 'Start: Review one small PR' }).click();
  await status('side', 'active');
  assert.equal(await page.evaluate(() => fx.map().attempts.b), undefined, 'a side quest is no attempt at the boss');
  await page.getByRole('button', { name: 'Finish: Review one small PR' }).click();
  await says('Side quest done.');
  await page.getByRole('button', { name: 'Done: Review one small PR' }).waitFor();
  assert.deepEqual(await page.evaluate(() => fx.updates), [['b', { isDone: true }]]);

  // Failures are reported and change nothing.
  await pick('side');
  await page.evaluate(() => { fx.fail.save = true; });
  await page.getByRole('option', { name: /Stashed step/ }).click();
  await page.locator('#picker-error').getByText('Could not save your choice. Please try again.').waitFor();
  assert.deepEqual(await page.evaluate(() => fx.map().side), ['b']);
  await page.evaluate(() => { fx.fail.save = false; });
  await page.getByRole('option', { name: /Stashed step/ }).click();
  await picked();
  await page.evaluate(() => { fx.fail.save = true; });
  await page.getByRole('button', { name: 'Remove Review one small PR from side quests' }).click();
  await says('That did not work. Please try again.');
  assert.equal(await page.locator('#camp li').count(), 2, 'a failed removal keeps the side quest');
  await page.evaluate(() => { fx.fail.save = false; });
  await page.getByRole('button', { name: 'Remove Review one small PR from side quests' }).click();
  await page.locator('#camp li').nth(1).waitFor({ state: 'detached' });

  // Choosing a boss turns its subtasks into steps, so they leave the side quests.
  await pick('boss');
  await page.getByRole('option', { name: /^Parent/ }).click();
  await page.locator('#node-side .stop-value').getByText('Stash for later…').waitFor();
  assert.deepEqual(await page.evaluate(() => fx.map().side), []);

  // A side quest that got subtasks later says what to do instead.
  const grown = await open(browser, errors, { tasks: [task('G', 'Grown', { subTaskIds: ['g'] }), task('g', 'Step', { parentId: 'G' })], state: saved({ side: ['G'] }) });
  await grown.show('side');
  await grown.page.getByRole('button', { name: 'Start: Grown' }).click();
  await grown.says('This quest has steps now.');
}

/** A break stops the timer, a buff does not. */
async function breather(browser, errors) {
  const { page, show, pick, press, button, says, status } = await open(browser, errors, { tasks: [task('a', 'Boss')], state: saved({ boss: 'a', buff: 'Tea', recovery: 'Walk outside' }), running: 'a' });
  await status('boss', 'active'); // it was started before the map opened: plugin.js knew
  await pick('buff');
  await page.locator('#ritual-note').getByText('leaves your task timer running').waitFor();
  await page.locator('#cancel').click();
  await press('Buff acquired');
  await button('Done for today ✓');
  assert.equal(await page.evaluate(() => fx.running), 'a');
  await show('recovery');
  await page.locator('#detail-hint').getByText('Taking a breather stops your task timer.').waitFor();
  await press('Take a breather');
  await says('Timer stopped. Take your time.');
  assert.deepEqual(await page.evaluate(() => [fx.running, fx.stopped]), [null, 1]);
  await status('boss', 'chosen');
}

/** Days follow Super Productivity's day, which can start later than midnight. */
async function days(browser, errors) {
  // Half past one at night, with a day that starts at four: it is still Thursday.
  const night = new Date(2026, 2, 6, 1, 30).getTime(), thursday = '2026-03-05';
  const { page, pick, press, options, status, button } = await open(browser, errors, {
    today: thursday, offset: 4 * 3600000,
    tasks: [
      task('later', 'Some day'), task('fri', 'Planned for Friday', { dueDay: '2026-03-06' }), task('late', 'Late', { dueDay: '2026-03-04' }), task('thu', 'Thursday', { dueDay: thursday, timeEstimate: 5400000 }),
      task('call', 'Call at two at night', { dueWithTime: new Date(2026, 2, 6, 2, 0).getTime() }), task('missed', 'Missed call', { dueWithTime: new Date(2026, 2, 4, 9, 0).getTime(), timeEstimate: 7200000 }),
      task('won', 'Won tonight', { isDone: true, doneOn: night }), task('old', 'Won on Wednesday', { isDone: true, doneOn: new Date(2026, 2, 5, 3, 0).getTime() }),
    ],
    state: saved({ side: ['won', 'old', 'archived'], buff: 'Tea', recovery: 'Nap', rituals: { buff: '2026-3-5', recovery: '2026-3-4' } }),
  });
  await status('buff', 'complete'); // saved by v0.3 without leading zeros
  await status('recovery', 'chosen');
  await page.locator('#node-side').click();
  assert.deepEqual(await page.locator('#camp .row-title').allTextContents(), ['Won tonight'], 'quests finished on an earlier day leave the map');
  await pick('boss');
  assert.deepEqual(await options(), ['Late | Overdue', 'Thursday | Today · ~1h 30m', 'Call at two at night | Today', 'Missed call | Overdue · ~2h', 'Some day', 'Planned for Friday']);
  await page.locator('#cancel').click();
  await page.locator('#close-detail').click();
  await page.locator('#node-recovery').click();
  await press('Take a breather');
  await button('Done for today ✓');
  assert.deepEqual(await page.evaluate(() => fx.map()), { version: 3, boss: null, side: ['won'], buff: 'Tea', recovery: 'Nap', attempts: {}, rituals: { buff: thursday, recovery: thursday } });
  // A new day makes room again.
  await page.evaluate(() => { fx.today = '2026-03-06'; fx.fire('dayChange', { todayStr: fx.today }); });
  for (const role of ['buff', 'recovery']) await status(role, 'chosen');
  await status('side', 'empty');
}

/** Changes made elsewhere show up, without getting in the way. */
async function liveChanges(browser, errors) {
  const { page, show, status, says, button } = await open(browser, errors, { tasks: [task('a', 'Boss', { subTaskIds: ['s1', 's2'] }), task('s1', 'One', { parentId: 'a' }), task('s2', 'Two', { parentId: 'a' }), task('b', 'Other')], state: saved({ boss: 'a' }) });
  // While a task is tracked, the app reports changed data every second. Nothing visible changes, so nothing is rebuilt.
  await show('boss');
  await page.getByRole('button', { name: 'Start step: Two' }).focus();
  await page.evaluate(async () => { window.row = document.activeElement; for (let i = 0; i < 3; i++) { fx.tasks[1].timeSpent = i * 1000; fx.fire('dataChanged'); await new Promise(resolve => setTimeout(resolve, 20)); } });
  assert.equal(await page.evaluate(() => document.activeElement === window.row && !document.activeElement.disabled), true, 'tracking time does not rebuild the card');
  // A visible change does rebuild it, and the keyboard stays where it was.
  await page.evaluate(() => { fx.tasks[1].isDone = true; fx.fire('dataChanged'); });
  await page.locator('#steps-summary').getByText('1 of 2 steps cleared', { exact: false }).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Start step: Two');
  // Defeated in the task list: the map celebrates too.
  await page.evaluate(() => { fx.tasks[2].isDone = true; fx.tasks[0].isDone = true; fx.fire('dataChanged'); });
  await button('Boss defeated ✓');
  await says('Victory!');
  // Another device chose a new boss.
  await page.evaluate(() => { fx.state = JSON.stringify({ version: 3, boss: 'b' }); fx.fire('persistedDataChanged'); });
  await button('Face the boss');
  assert.equal(await page.locator('#node-boss .stop-value').textContent(), 'Other');
  // Giving up on a task is not a victory: it just leaves the map. So does a deleted task.
  await page.evaluate(() => { Object.assign(fx.tasks[3], { isDone: true, doneOn: 7, wontDoOn: 7 }); fx.fire('dataChanged'); });
  await status('boss', 'empty');
  assert.equal(await page.locator('#act').isVisible(), false);

  // A change reported while the map is busy loading is not lost.
  const late = await open(browser, errors, { tasks: [task('L', 'Late boss')], state: saved({ boss: 'L' }) });
  await late.page.evaluate(() => {
    let release; fx.gate = new Promise(resolve => { release = resolve; });
    fx.fire('dataChanged');
    fx.tasks[0].isDone = true; fx.fire('dataChanged');
    fx.gate = null; release();
  });
  await late.status('boss', 'complete');
}

/** Loading fails, or finds something old or broken. */
async function loading(browser, errors) {
  const slow = await open(browser, errors, { tasks: [task('a', 'Boss')], state: saved({ boss: 'a' }), fail: { load: true }, clock: true });
  await slow.says('Could not load your quest. Trying again…');
  assert.equal(await slow.page.locator('#node-boss').isDisabled(), true);
  await slow.page.evaluate(() => { fx.fail.load = false; });
  await slow.page.clock.runFor(6000);
  await slow.status('boss', 'chosen');
  assert.equal(await slow.page.locator('#status.shown').count(), 0, 'the message leaves once loading worked');

  const broken = await open(browser, errors, { tasks: [task('a', 'Boss')], state: '{"version":3,"boss' });
  await broken.says('Your saved map could not be read, so this one starts fresh.');
  await broken.pick('boss');
  await broken.page.getByRole('option').click();
  await broken.status('boss', 'chosen');

  // v0.1 saved its default rituals as if chosen; those are cleared, real choices are kept.
  const legacy = await open(browser, errors, { state: JSON.stringify({ boss: null, side: null, buff: 'Coffee + music', recovery: 'Walk outside', attempts: {}, rituals: {} }) });
  for (const role of roles) assert.equal(await legacy.page.locator('#node-' + role).getAttribute('data-status'), 'empty', 'legacy ' + role);
  // v0.2 kept a single side quest; it moves into the list.
  const migrated = await open(browser, errors, { tasks: [task('b', 'Review one small PR')], state: JSON.stringify({ version: 2, buff: 'Coffee + music', side: 'b', attempts: {}, rituals: {} }) });
  await migrated.status('buff', 'chosen');
  await migrated.page.locator('#node-side .stop-value').getByText('1 waiting').waitFor();
}

/** Stops, card and picker fit every size, and the land leaves the stops alone. */
function layout(sizes) {
  return async (browser, errors) => {
    const { page, show, pick, picked } = await open(browser, errors, {
      tasks: [task('a', 'A very long final boss task with plenty of detail '.repeat(8)), task('b', 'UnbrokenTaskTitle'.repeat(20))],
      state: saved({ boss: 'a', side: ['b'], buff: 'Put on a focus playlist', recovery: 'Get a glass of water' }),
      // The UI kit gives .card a display value. A closed picker must stay closed all the same.
      css: '@layer sp-ui-kit { .card { display: block; padding: 16px; } } body { font-size: 16px; line-height: 1.5; }',
    });
    assert.equal(await page.locator('#picker').isVisible(), false, 'the closed picker does not show');
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(() => { const { width, height } = map.getBoundingClientRect(), drawn = document.querySelector('.trails').viewBox.baseVal; return Math.abs(drawn.width - width) < 1 && Math.abs(drawn.height - height) < 1; }); // redrawn for the new size
      const issues = await page.evaluate(() => {
        const failures = [], bounds = map.getBoundingClientRect();
        const apart = (a, b) => a.left >= b.right || a.right <= b.left || a.top >= b.bottom || a.bottom <= b.top;
        if (document.documentElement.scrollWidth > innerWidth) failures.push('horizontal overflow');
        const stops = [...document.querySelectorAll('.stops li')].map(li => ({ role: li.dataset.role, rect: li.getBoundingClientRect() }));
        stops.forEach(({ role, rect }, i) => {
          if (rect.left < bounds.left - 1 || rect.right > bounds.right + 1 || rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1) failures.push(role + ' outside map');
          for (const other of stops.slice(i + 1)) if (!apart(rect, other.rect)) failures.push(`${role} overlaps ${other.role}`);
        });
        for (const element of document.querySelectorAll('.stop-label, .slot, #act, header')) {
          if (element.scrollWidth > element.clientWidth + 1) failures.push('content overflow: ' + (element.id || element.className || element.tagName));
        }
        // Nothing grows through a stop or its label, and the trail crosses the river on a bridge.
        const labels = [...document.querySelectorAll('.stops .orb, .stop-label')].map(element => element.getBoundingClientRect());
        for (const use of document.querySelectorAll('#scenery use:not([href="#mountain"])')) if (labels.some(rect => !apart(rect, use.getBoundingClientRect()))) failures.push(use.getAttribute('href') + ' under a stop');
        const bridge = document.querySelector('.deck').getBoundingClientRect(), river = document.querySelector('.water'), length = river.getTotalLength();
        const x = (bridge.left + bridge.right) / 2 - bounds.left, y = (bridge.top + bridge.bottom) / 2 - bounds.top;
        if (!Array.from({ length: 400 }, (_, i) => river.getPointAtLength(length * i / 400)).some(point => Math.hypot(point.x - x, point.y - y) < 6)) failures.push('no river under the bridge');
        return failures;
      });
      assert.deepEqual(issues, [], `${width}×${height}`);
      for (const role of roles) {
        await show(role);
        const card = await page.evaluate(role => {
          const bounds = map.getBoundingClientRect(), panel = document.querySelector('#panel').getBoundingClientRect();
          const orb = document.querySelector(`#node-${role} .orb`).getBoundingClientRect();
          return { insideX: panel.left >= bounds.left - 1 && panel.right <= bounds.right + 1, coversStop: panel.left < orb.right && panel.right > orb.left && panel.top < orb.bottom && panel.bottom > orb.top, overflow: document.documentElement.scrollWidth > innerWidth };
        }, role);
        assert.deepEqual(card, { insideX: true, coversStop: false, overflow: false }, `${role} card ${width}×${height}`);
        await pick(role);
        assert.equal(await page.locator('#picker').evaluate(element => element.scrollWidth <= element.clientWidth), true, `${role} picker ${width}`);
        const box = await page.locator('#picker').boundingBox();
        assert.ok(box.y >= 0 && box.y + box.height <= height + 1, `${role} picker fits ${width}×${height}`);
        await page.locator('#cancel').click();
        await picked();
        await page.locator('#close-detail').click();
      }
    }
  };
}

/** The view can be wide while its content is not, and long task lists scroll instead of squashing. */
async function narrowContent(browser, errors) {
  const { page, pick } = await open(browser, errors, { viewport: { width: 1440, height: 900 }, tasks: Array.from({ length: 40 }, (_, i) => task('t' + i, `Task number ${i}`, { dueDay: dayStr() })) });
  await page.evaluate(() => { document.body.style.width = '500px'; });
  assert.equal(await page.locator('.map').evaluate(element => element.clientHeight > element.clientWidth), true, 'narrow content in a wide view uses the portrait map');
  await pick('boss');
  const rows = await page.locator('#task-choice').evaluate(list => ({ scrolls: list.scrollHeight > list.clientHeight, lowest: Math.min(...[...list.children].map(row => row.offsetHeight - row.scrollHeight)), height: Math.min(...[...list.children].map(row => row.offsetHeight)) }));
  assert.ok(rows.scrolls && rows.lowest >= 0 && rows.height >= 44, JSON.stringify(rows));
}

/** Some themes have see-through pages and cards; what lies on top of the map must stay readable. */
async function seeThroughThemes(browser, errors) {
  for (const dark of [0, 1]) {
    const { page, show } = await open(browser, errors, { tasks: [task('a', 'Boss')], state: saved({ boss: 'a' }), css: `:root { --is-dark-theme: ${dark}; --bg: transparent; --card-bg: rgba(${dark ? '44, 46, 54' : '255, 255, 255'}, .1); }` });
    await show('boss');
    // Every colour as the browser paints it: red, green, blue, alpha.
    const colours = await page.evaluate(() => {
      const context = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');
      const painted = colour => { context.clearRect(0, 0, 1, 1); context.fillStyle = colour; context.fillRect(0, 0, 1, 1); return [...context.getImageData(0, 0, 1, 1).data]; };
      const fills = ['.land', '.crown', '.peak', '.deck'].map(shape => getComputedStyle(document.querySelector('#scenery ' + shape) || document.querySelector(shape)).fill);
      return [...['#panel', '#picker', '#status', '#node-buff .orb', '#node-buff .stop-label', '.map'].map(selector => getComputedStyle(document.querySelector(selector)).backgroundColor), getComputedStyle(document.querySelector('.step')).color, ...fills].map(painted);
    });
    for (const [red, , , alpha] of colours.slice(0, 7)) { assert.equal(alpha, 255); assert.ok(dark ? red < 90 : red > 200, `a ${dark ? 'dark' : 'light'} theme stays that way: ${JSON.stringify(colours)}`); }
    for (const [, , , alpha] of colours.slice(7)) assert.equal(alpha, 255, 'overlapping trees and hills are solid');
  }
}

/** The page also runs on its own, with sample tasks. */
async function demo(browser, errors) {
  const page = await browser.newPage({ viewport: { width: 1300, height: 950 } });
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  await page.locator('#demo').waitFor();
  for (const role of roles) assert.equal(await page.locator('#node-' + role).getAttribute('data-status'), 'empty', 'demo ' + role);
  await page.locator('#node-boss').click();
  await page.locator('#choice').click();
  await page.locator('#task-search').fill('sync');
  await page.keyboard.press('Enter');
  for (let step = 0; step < 3; step++) { await page.getByRole('button', { name: 'Take the next step' }).click(); await page.getByRole('button', { name: 'Clear this step' }).click(); }
  await page.screenshot({ path: shot('desktop'), animations: 'disabled' });
  await page.getByRole('button', { name: 'Defeat the boss' }).click();
  await page.locator('#status.shown').getByText('Demo: victory! No real task was changed.').waitFor();
  await page.reload(); // the sample tasks start over, the choices stay
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#node-boss').click();
  await page.getByText('3 attempts · Still standing').waitFor();
  await page.screenshot({ path: shot('mobile'), fullPage: true, animations: 'disabled' });
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const errors = [];
  try {
    // Independent pages, so they can all run at the same time.
    await Promise.all([
      choosing, facingTheBoss, steps, sideQuests, breather, days, liveChanges, loading, narrowContent, seeThroughThemes,
      layout([[240, 500], [280, 600], [320, 480], [320, 568]]), layout([[380, 650], [390, 844], [508, 668], [600, 800]]),
      layout([[768, 1024], [844, 390], [1024, 600], [1024, 768]]), layout([[1100, 800], [1200, 700], [1440, 1000]]),
    ].map(part => part(browser, errors)));
    await demo(browser, errors); // on its own: with many pages open, Chromium can lose a file:// page's session storage on reload
    assert.deepEqual(errors, []);
    console.log(`PASS: empty start, task picker, rituals, facing the boss, steps, side quests, breaks, logical days, live changes, failed and old data, 15 responsive sizes, see-through themes, and demo. Screenshots: ${shot('desktop')}, ${shot('mobile')}`);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
