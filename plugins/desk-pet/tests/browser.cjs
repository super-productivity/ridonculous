// Opens demo.html (which loads plugin.js) with a fake PluginAPI and checks Mochi's mood for hand-written task histories.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const url = pathToFileURL(path.resolve(__dirname, '../demo.html')).href;

// "Now" for every case: 19 Nov 2026, 12:00 local time.
const NOW = new Date(2026, 10, 19, 12, 0).getTime();
const at = (day, hour = 10) => new Date(2026, 10, day, hour, 0).getTime();
const done = (id, ts) => ({ id, title: id, isDone: true, doneOn: ts });
const open = (id, extra = {}) => ({ id, title: id, isDone: false, ...extra });

const pile = [1, 2, 3, 4].map(day => open(`late${day}`, { dueDay: `2026-11-0${day}` }));

/** A page with a fixed clock, plus helpers to start Mochi on a hand-written history and to read what they show. */
async function openPage(browser, errors) {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.setFixedTime(NOW);

  // settings: what loadSyncedData returns (an object is stringified); habits: the app's simple counters; bottomBar: the phone layout's button bar.
  const load = async ({ tasks = [], archived = [], offsetMs = 0, failTasks = false, hidden = false, position = '', settings = null, habits = [], bottomBar = false }) => {
    await page.addInitScript(fixture => {
      window.fixture = { ...fixture, hooks: {}, hookList: {}, archiveReads: 0, taskReads: 0, buttons: [], snacks: [], dialogs: [], unload: null };
      localStorage.setItem('ridonculous-desk-pet-hidden', fixture.hidden ? '1' : '');
      localStorage.setItem('ridonculous-desk-pet-position', fixture.position);
      window.q = id => document.querySelector('ridonculous-desk-pet')?.shadowRoot.getElementById(id);
      window.PluginAPI = {
        Hooks: { DATA_CHANGED: 'dataChanged', DAY_CHANGE: 'dayChange', PERSISTED_DATA_CHANGED: 'persistedDataChanged', ACTION: 'action' },
        registerHook: (name, cb) => { (window.fixture.hookList[name] ||= []).push(cb); window.fixture.hooks[name] = payload => window.fixture.hookList[name].forEach(fn => fn(payload)); },
        registerHeaderButton: cfg => { window.fixture.buttons.push(cfg); },
        onUnload: fn => { window.fixture.unload = fn; },
        getTasks: async () => { window.fixture.taskReads++; if (window.fixture.failTasks) throw Error('Task read failed'); return structuredClone(window.fixture.tasks); },
        getArchivedTasks: async () => { window.fixture.archiveReads++; return structuredClone(window.fixture.archived); },
        getDayContext: async () => ({ todayStr: '2026-11-19', startOfNextDayDiffMs: window.fixture.offsetMs }),
        getAppState: async () => ({ simpleCounters: Object.fromEntries(window.fixture.habits.map(h => [h.id, h])) }),
        loadSyncedData: async () => window.fixture.settings,
        persistDataSynced: async data => { if (window.fixture.failSave) throw Error('Sync storage is full'); window.fixture.settings = data; window.fixture.hooks.persistedDataChanged(); },
        registerConfigHandler: fn => { window.fixture.openConfig = fn; },
        showSnack: snack => { window.fixture.snacks.push(snack.msg); },
        // Like the host: shows the HTML, runs the clicked button's onClick, then closes.
        openDialog: cfg => new Promise(resolve => {
          const box = Object.assign(document.createElement('section'), { id: 'dialog', innerHTML: cfg.htmlContent });
          for (const { label, onClick } of cfg.buttons) {
            const button = Object.assign(document.createElement('button'), { textContent: label });
            button.addEventListener('click', async () => { await onClick(); box.remove(); resolve(label); });
            box.append(button);
          }
          window.fixture.dialogs.push(cfg.title);
          document.body.append(box);
        }),
      };
      if (fixture.bottomBar) document.addEventListener('DOMContentLoaded', () => { // after the plugin started, like when the app leaves focus mode
        document.body.append(Object.assign(document.createElement('nav'), { className: 'mobile-bottom-nav', style: 'position: fixed; left: 0; right: 0; bottom: 0; height: 56px' }));
      });
    }, { tasks, archived, offsetMs, failTasks, hidden, position, settings: settings && typeof settings === 'object' ? JSON.stringify(settings) : settings, habits, bottomBar });
    await page.goto(url);
    await page.waitForFunction(() => q('mood')?.textContent !== 'Mochi is waking up…');
  };
  const read = () => page.evaluate(() => ({
    mood: q('mood').textContent,
    cls: q('pet').getAttribute('class'),
    stats: [...q('stats').querySelectorAll('span')].map(line => line.textContent).join(' | '),
    // Which body shape is actually drawn: exactly one mood group should be visible.
    shape: [...document.querySelector('ridonculous-desk-pet').shadowRoot.querySelectorAll('.mood')].filter(g => getComputedStyle(g).display !== 'none').map(g => g.classList[1]).join(),
  }));
  const fireChange = async mutate => {
    await page.evaluate(`(${mutate})(window.fixture); window.fixture.hooks.dataChanged();`);
    await page.waitForTimeout(100);
  };
  return { page, load, read, fireChange };
}

async function moods(browser, errors) {
  const { page, load, read, fireChange } = await openPage(browser, errors);
  // A brand-new user is hungry, not neglected.
  await load({});
  assert.deepEqual(await read(), { mood: 'Mochi is hungry', cls: 'pet hungry', shape: 'm-hungry', stats: '0 of 3 snacks today · 0 overdue | Never fed yet' });

  // Only Mochi catches the pointer: the (invisible) bubble area above them lets clicks through to the app.
  const box = await page.locator('ridonculous-desk-pet #pet').boundingBox();
  assert.notEqual(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName, [box.x + box.width / 2, box.y - 40]), 'RIDONCULOUS-DESK-PET');
  assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName, [box.x + box.width / 2, box.y + box.height / 2]), 'RIDONCULOUS-DESK-PET');

  await page.locator('ridonculous-desk-pet #pet').hover(); // hovering Mochi still opens the bubble
  await page.waitForFunction(() => getComputedStyle(document.querySelector('ridonculous-desk-pet').shadowRoot.querySelector('.bubble')).opacity === '1');
  await page.mouse.move(0, 0);

  // Two snacks today, one overdue: still content.
  await load({ tasks: [done('a', at(19, 9)), done('b', at(19, 11)), open('c', { dueDay: '2026-11-18' }), open('d', { dueDay: '2026-11-19' })] });
  assert.deepEqual(await read(), { mood: 'Mochi is content', cls: 'pet content', shape: 'm-content', stats: '2 of 3 snacks today · 1 overdue' });

  // Three snacks today reach the daily goal, even with a pile of overdue tasks waiting.
  await load({ tasks: [done('a', at(19, 8)), done('b', at(19, 9)), done('c', at(19, 10)), ...pile] });
  assert.deepEqual(await read(), { mood: 'Mochi is overjoyed', cls: 'pet overjoyed', shape: 'm-overjoyed', stats: '3 snacks today · 4 overdue' });
  assert.equal(await page.evaluate(() => q('line').textContent), 'A full belly! Mochi can\'t stop bouncing.');

  // Three overdue (two by day, one by time earlier today) outweigh two snacks; a future time or a done task is not overdue.
  await load({ tasks: [done('a', at(19)), open('b', { dueDay: '2026-11-17' }), open('c', { dueDay: '2026-11-10' }),
    open('d', { dueWithTime: at(19, 11) }), open('e', { dueWithTime: at(19, 15) }), { ...done('f', at(19)), dueDay: '2026-11-01' }] });
  assert.deepEqual(await read(), { mood: 'Mochi is grumpy', cls: 'pet grumpy', shape: 'm-grumpy', stats: '2 of 3 snacks today · 3 overdue' });

  // Last snack four days ago: sulking. Two days ago: just hungry.
  await load({ archived: [done('a', at(15)), done('b', at(12))] });
  assert.deepEqual(await read(), { mood: 'Mochi is sulking', cls: 'pet sulking', shape: 'm-sulking', stats: '0 of 3 snacks today · 0 overdue | Last snack 4 days ago' });
  assert.match(await page.evaluate(() => q('line').textContent), /Nothing finished in 4 days/);
  // The sulking "hmph" sits outside Mochi's button and must not catch clicks either.
  assert.notEqual(await page.evaluate(() => {
    const r = document.querySelector('ridonculous-desk-pet').shadowRoot.querySelector('text.hmph').getBoundingClientRect();
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.tagName;
  }), 'RIDONCULOUS-DESK-PET');
  await load({ archived: [done('a', at(16))] }); // three days, like a Friday seen from Monday: a weekend off is fine
  assert.equal((await read()).mood, 'Mochi is hungry');
  // "Won't do" marks a task done, but dismissing work doesn't feed Mochi.
  await load({ tasks: [{ ...done('w', at(19)), wontDoOn: at(19) }], archived: [done('a', at(10))] });
  assert.equal((await read()).mood, 'Mochi is sulking');
  // An unfinished subtask archived with its finished parent is not overdue.
  await load({ tasks: [done('a', at(19))], archived: [open('s', { dueDay: '2026-11-01' }), open('t', { dueDay: '2026-11-02' }), open('u', { dueDay: '2026-11-03' })] });
  assert.equal((await read()).stats, '1 of 3 snacks today · 0 overdue');
  await load({ archived: [done('a', at(17))] });
  assert.equal((await read()).mood, 'Mochi is hungry');

  // With the day starting at 04:00, a task finished at 02:00 belongs to yesterday.
  await load({ tasks: [done('a', at(19, 2))], offsetMs: 4 * 3600000 });
  assert.deepEqual(await read(), { mood: 'Mochi is hungry', cls: 'pet hungry', shape: 'm-hungry', stats: '0 of 3 snacks today · 0 overdue | Last snack yesterday' });

  // Finishing a task feeds Mochi with a munch; Finish Day archiving keeps today's snacks counted.
  await load({ tasks: [done('a', at(19, 9)), open('b')] });
  assert.equal((await read()).stats, '1 of 3 snacks today · 0 overdue');
  await fireChange(f => { f.tasks[1] = { ...f.tasks[1], isDone: true, doneOn: Date.now() }; });
  assert.deepEqual(await read(), { mood: 'Nom nom!', cls: 'pet content munch', shape: 'm-content', stats: '2 of 3 snacks today · 0 overdue' });
  const plus = page.locator('ridonculous-desk-pet .plus');
  assert.equal(await plus.textContent(), '+1');
  assert.ok(await plus.evaluate(el => { el.getAnimations()[0].finish(); return el.getBoundingClientRect().top >= q('pet').getBoundingClientRect().top - 10; }), 'the +1 fades out before it reaches the bubble');
  await page.waitForFunction(() => q('mood').textContent === 'Mochi is content' && !q('pet').classList.contains('munch')); // back to the mood after munching
  const readsBefore = await page.evaluate(() => fixture.archiveReads);
  await fireChange(() => {}); // a tracking tick must not re-read the archive
  assert.equal(await page.evaluate(() => fixture.archiveReads), readsBefore);
  await fireChange(f => { f.archived = f.tasks; f.tasks = []; });
  assert.equal(await page.evaluate(() => fixture.archiveReads), readsBefore + 1);
  assert.equal((await read()).stats, '2 of 3 snacks today · 0 overdue');

  // Finish Day and a new completion in the same refresh: the done count stays 1, but the archived snack still counts.
  await load({ tasks: [done('a', at(19, 9)), open('b')] });
  await fireChange(f => { f.archived = [f.tasks[0]]; f.tasks = [{ ...f.tasks[1], isDone: true, doneOn: Date.now() }]; });
  assert.equal((await read()).stats, '2 of 3 snacks today · 0 overdue');
  // A task restored from the archive is counted once, not twice.
  await fireChange(f => { f.tasks.push(f.archived[0]); });
  assert.equal((await read()).stats, '2 of 3 snacks today · 0 overdue');
  // Tasks finished and archived on another device reach the archive after the task list changed; the app then says so.
  await page.evaluate(ts => { fixture.archived.push({ id: 'phone', isDone: true, doneOn: ts }); fixture.hooks.action({ action: { type: '[Archive] Remote Archive Data Applied' } }); }, at(19, 11));
  await page.waitForFunction(() => q('mood').textContent === 'Nom nom!');
  assert.equal((await read()).stats, '3 snacks today · 0 overdue');
}

async function settings(browser, errors) {
  const { page, load, read } = await openPage(browser, errors);
  // Settings: snacks by priority (stored as numbers or as words), a daily goal, and overdue tasks that don't bother Mochi.
  const custom = { goal: 6, snacks: { none: 1, low: 0, medium: 2, high: 3 }, overdue: false, habits: [] };
  const mixed = [done('none', at(19)), { ...done('p1', at(19)), priority: 3 }, { ...done('p1 word', at(12)), priority: 'high' }, { ...done('p2', at(19)), priority: 'medium' }, { ...done('p3', at(19)), priority: 1 }];
  await load({ settings: custom, tasks: [mixed[0], mixed[1], mixed[4], ...pile] });
  assert.deepEqual(await read(), { mood: 'Mochi is content', cls: 'pet content', shape: 'm-content', stats: '4 of 6 snacks today' });
  await load({ settings: custom, tasks: [mixed[0], mixed[1], mixed[3], mixed[4], ...pile] });
  assert.deepEqual(await read(), { mood: 'Mochi is overjoyed', cls: 'pet overjoyed', shape: 'm-overjoyed', stats: '6 snacks today' });
  // Tasks worth 0 snacks never feed Mochi, and years of them in the archive don't hide an older real meal.
  await load({ settings: { ...custom, snacks: { ...custom.snacks, none: 0 } }, archived: [...Array.from({ length: 300 }, (_, i) => done(`n${i}`, at(18))), mixed[2]] });
  assert.equal((await read()).stats, '0 of 6 snacks today | Last snack 7 days ago');
  for (const broken of ['not json', '"text"', '{"goal":0,"snacks":{"none":-1,"high":"9"},"habits":"all"}']) {
    await load({ settings: broken, tasks: [done('a', at(19)), ...pile] });
    assert.equal((await read()).stats, '1 of 3 snacks today · 4 overdue', `defaults for ${broken}`);
  }

  // Only picked habits feed Mochi: once a day, whatever the count, and past days count for "last snack".
  const water = { id: 'water', title: 'Drink water', isEnabled: true, countOnDay: { '2026-11-19': 5, '2026-11-18': 1 } };
  const smoking = { id: 'smoking', title: 'Smoking', isEnabled: true, countOnDay: { '2026-11-19': 3 } };
  const run = { id: 'run', title: 'Run', isEnabled: true, countOnDay: { '2026-11-17': 1, '2026-11-19': 0 } };
  await load({ habits: [water, smoking, run] });
  assert.equal((await read()).stats, '0 of 3 snacks today · 0 overdue | Never fed yet');
  await load({ habits: [water, smoking, run], settings: { habits: ['water', 'run'] } });
  assert.equal((await read()).stats, '1 of 3 snacks today · 0 overdue');
  await load({ habits: [smoking, run], settings: { habits: ['run'] } });
  assert.equal((await read()).stats, '0 of 3 snacks today · 0 overdue | Last snack 2 days ago');
  // Checking off a habit changes no task, so Mochi listens for the app's habit actions.
  await page.evaluate(() => { fixture.habits[1].countOnDay['2026-11-19'] = 1; fixture.hooks.action({ action: { type: '[Task] SetCurrentTask' } }); });
  await page.waitForTimeout(100);
  assert.equal((await read()).mood, 'Mochi is hungry');
  await page.evaluate(() => fixture.hooks.action({ action: { type: '[SimpleCounter] Increase SimpleCounter Counter Today' } }));
  await page.waitForFunction(() => q('mood').textContent === 'Nom nom!');

  // The settings dialog shows the current values; Save stores them and redraws, and richer snacks are not a new meal.
  const onDialog = selector => page.locator(`#dialog ${selector}`);
  await load({ habits: [water, { ...smoking, title: '<b>Smoking</b>' }, { ...run, isEnabled: false }], tasks: [{ ...done('a', at(19)), priority: 3 }, ...pile] });
  assert.equal((await read()).mood, 'Mochi is grumpy');
  await page.evaluate(() => { fixture.openConfig(); });
  assert.deepEqual(await onDialog('input[type=number]').evaluateAll(all => all.map(input => input.value)), ['3', '1', '1', '1', '1']);
  assert.deepEqual(await onDialog('input[type=checkbox]').evaluateAll(all => all.map(input => [input.closest('label').textContent.trim(), input.checked])),
    [['Drink water', false], ['<b>Smoking</b>', false], ['Overdue tasks make Mochi grumpy', true]]);
  await onDialog('#desk-pet-goal').fill('4');
  await onDialog('#desk-pet-snacks-high').fill('2');
  await onDialog('#desk-pet-snacks-low').fill(''); // left empty: keeps its old value
  await onDialog('#desk-pet-snacks-medium').fill('-5');
  await page.getByLabel('Drink water').check();
  await page.getByLabel('Overdue tasks make Mochi grumpy').uncheck();
  await onDialog('button:has-text("Save")').click();
  await onDialog('button').first().waitFor({ state: 'detached' });
  assert.deepEqual(JSON.parse(await page.evaluate(() => fixture.settings)), { goal: 4, snacks: { none: 1, low: 1, medium: 0, high: 2 }, overdue: false, habits: ['water'] });
  assert.deepEqual(await read(), { mood: 'Mochi is content', cls: 'pet content', shape: 'm-content', stats: '3 of 4 snacks today' });
  assert.equal(await page.locator('.plus').count(), 0, 'no fake +N for changed settings');
  // The same when another device changed them.
  await page.evaluate(() => { fixture.settings = JSON.stringify({ snacks: { high: 9 } }); fixture.hooks.persistedDataChanged(); });
  await page.waitForFunction(() => q('mood').textContent === 'Mochi is overjoyed');
  assert.equal(await page.locator('.plus').count(), 0, 'no fake +N for synced settings');
  // Right-clicking Mochi opens it too; Cancel changes nothing. A long touch press starts drags, so it doesn't.
  await page.locator('#pet').click({ button: 'right' });
  assert.equal(await onDialog('#desk-pet-snacks-high').inputValue(), '9');
  await onDialog('#desk-pet-snacks-high').fill('1');
  await onDialog('button:has-text("Cancel")').click();
  assert.equal(await page.evaluate(() => fixture.settings), '{"snacks":{"high":9}}');
  await page.evaluate(() => q('pet').dispatchEvent(new PointerEvent('contextmenu', { bubbles: true, cancelable: true, pointerType: 'touch' })));
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => fixture.dialogs.length), 2);
  // A failed save says so and leaves Mochi's rules alone.
  await page.evaluate(() => { fixture.failSave = true; fixture.openConfig(); });
  await onDialog('#desk-pet-goal').fill('50');
  await onDialog('button:has-text("Save")').click();
  await page.waitForFunction(() => fixture.snacks.length === 1);
  assert.match(await page.evaluate(() => fixture.snacks[0]), /Couldn't save Mochi's settings: Sync storage is full/);
  assert.equal((await read()).mood, 'Mochi is overjoyed');
}

async function pettingAndMoving(browser, errors) {
  const { page, load, fireChange } = await openPage(browser, errors);
  // Petting adds a heart.
  await load({});
  await page.locator('#pet').click();
  assert.equal(await page.locator('.heart').count(), 1);
  // After the squish, Mochi goes back to their idle animation instead of freezing.
  await page.waitForTimeout(700);
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.querySelector('ridonculous-desk-pet').shadowRoot.querySelector('.wobble')).animationName), 'squish');

  // Dragging moves Mochi and doesn't count as petting; the spot is remembered.
  await load({});
  const centre = async () => { const b = await page.locator('#pet').boundingBox(); return [Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 2)]; };
  const drag = async (x, y) => {
    const [fromX, fromY] = await centre();
    await page.mouse.move(fromX, fromY); await page.mouse.down(); await page.mouse.move(x, y, { steps: 6 }); await page.mouse.up();
  };
  // While held, the bubble stays out of the way.
  { const [fx, fy] = await centre(); await page.mouse.move(fx, fy); await page.mouse.down(); await page.mouse.move(fx - 200, fy - 200, { steps: 4 });
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('ridonculous-desk-pet').shadowRoot.querySelector('.bubble')).opacity), '0', 'bubble hidden mid-drag');
    await page.mouse.up(); }
  await drag(300, 240);
  assert.deepEqual(await centre(), [300, 240]);
  assert.equal(await page.locator('.heart').count(), 0, 'a drag is not a pet');
  const saved = await page.evaluate(() => localStorage.getItem('ridonculous-desk-pet-position'));
  // A plain click right after a drag still pets.
  await page.locator('#pet').click();
  assert.equal(await page.locator('.heart').count(), 1);
  // Near the top-left corner the bubble opens below and to the right, so it stays on screen.
  await drag(60, 60);
  await page.mouse.move(60, 60);
  await page.waitForFunction(() => getComputedStyle(document.querySelector('ridonculous-desk-pet').shadowRoot.querySelector('.bubble')).opacity === '1');
  const bubble = await page.locator('.bubble').boundingBox();
  assert.ok(bubble.x >= 0 && bubble.y >= 0, `bubble on screen: ${JSON.stringify(bubble)}`);
  // The remembered spot is used after a reload.
  await load({ position: saved });
  assert.deepEqual(await centre(), [300, 240]);
  // A spot that no longer fits (smaller window) is pulled back on screen.
  await page.setViewportSize({ width: 260, height: 200 });
  await page.waitForTimeout(100);
  const shrunk = await page.locator('#pet').boundingBox();
  assert.ok(shrunk.x + shrunk.width <= 260 && shrunk.y + shrunk.height <= 200, `Mochi on screen: ${JSON.stringify(shrunk)}`);
  await page.setViewportSize({ width: 1280, height: 720 });
  // Same when the window shrinks while Mochi is hidden: they come back on screen.
  await load({ position: saved });
  await page.evaluate(() => fixture.buttons[0].onClick());
  await page.setViewportSize({ width: 260, height: 200 });
  await page.waitForTimeout(100);
  await page.evaluate(() => fixture.buttons[0].onClick());
  const reshown = await page.locator('#pet').boundingBox();
  assert.ok(reshown.x >= 0 && reshown.x + reshown.width <= 260 && reshown.y + reshown.height <= 200, `Mochi back on screen: ${JSON.stringify(reshown)}`);
  await page.setViewportSize({ width: 1280, height: 720 });
  // A drag the browser cancels (e.g. a touch turned into a gesture) doesn't swallow the next keyboard pet.
  await page.evaluate(() => {
    const pet = q('pet'); const at = (type, x) => pet.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, buttons: 1, clientX: x, clientY: 300 }));
    at('pointerdown', 300); at('pointermove', 340); at('pointercancel', 340);
  });
  const heartsBefore = await page.locator('.heart').count();
  await page.locator('#pet').focus(); await page.keyboard.press('Enter');
  assert.equal(await page.locator('.heart').count(), heartsBefore + 1, 'keyboard pet after a cancelled drag');
  // Touch drags work too (real touch input through the browser, not synthetic events).
  await load({});
  const touch = await page.context().newCDPSession(page);
  const finger = (type, x, y) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  { const [x, y] = await centre(); await finger('touchStart', x, y);
    for (const step of [0.25, 0.5, 0.75, 1]) await finger('touchMove', x + (500 - x) * step, y + (300 - y) * step);
    await finger('touchEnd'); }
  assert.deepEqual(await centre(), [500, 300]);
  assert.equal(await page.locator('.heart').count(), 0, 'a touch drag is not a pet');
  // A broken saved value falls back to the corner instead of breaking Mochi.
  await load({ position: 'not json' });
  assert.deepEqual(await centre(), [1280 - 24 - 44, 720 - 20 - 44]);
  // Arrow keys move Mochi and are remembered; the keys don't reach the app's own shortcuts.
  await page.evaluate(() => { fixture.keys = []; document.addEventListener('keydown', event => fixture.keys.push(event.key)); });
  await page.locator('#pet').focus();
  for (const key of ['ArrowLeft', 'ArrowLeft', 'ArrowUp', 'a']) await page.keyboard.press(key);
  assert.deepEqual(await centre(), [1280 - 24 - 44 - 48, 720 - 20 - 44 - 24]);
  assert.deepEqual(await page.evaluate(() => fixture.keys), ['a']);
  // Mochi keeps their distance to the nearest edges when the window changes size, both ways.
  const byKeys = await page.evaluate(() => localStorage.getItem('ridonculous-desk-pet-position'));
  for (const size of [{ width: 900, height: 600 }, { width: 1400, height: 1000 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(100);
    assert.deepEqual(await centre(), [size.width - 24 - 44 - 48, size.height - 20 - 44 - 24]);
  }
  await load({ position: byKeys });
  assert.deepEqual(await centre(), [1400 - 24 - 44 - 48, 1000 - 20 - 44 - 24]);
  // On a phone, Mochi is smaller and stays above the app's bottom button bar, wherever they were left.
  await page.setViewportSize({ width: 390, height: 844 });
  await load({ bottomBar: true });
  await fireChange(() => {});
  assert.deepEqual(await centre(), [390 - 24 - 32, 844 - 56 - 20 - 32]);
  await drag(200, 840);
  assert.deepEqual(await centre(), [200, 844 - 56 - 32]);
  await page.setViewportSize({ width: 1280, height: 720 });
}

async function failedReads(browser, errors) {
  const { page, load, fireChange } = await openPage(browser, errors);
  await page.clock.install({ time: NOW }); // timers only run when told to, so the 5 s retries need no real waiting
  // A failed read is shown, not swallowed.
  await load({ failTasks: true });
  assert.equal(await page.evaluate(() => q('mood').textContent), 'Mochi is confused');
  assert.match(await page.evaluate(() => q('line').textContent), /Task read failed/);
  // A one-off failure recovers without waiting for a task change.
  await page.evaluate(() => { fixture.failTasks = false; });
  await page.clock.runFor(5000);
  await page.waitForFunction(() => q('mood').textContent === 'Mochi is hungry');
  // An outage doesn't pile up retries: ten failed change events leave one retry every 5 s, not ten.
  await fireChange(f => { f.failTasks = true; });
  for (let i = 0; i < 10; i++) await page.evaluate(() => fixture.hooks.dataChanged());
  const before = await page.evaluate(() => fixture.taskReads); // each event reads once; count only the retries after
  for (let i = 0; i < 11; i++) { await page.clock.runFor(1000); await page.waitForTimeout(20); }
  assert.equal(await page.evaluate(() => fixture.taskReads) - before, 2, 'retries in 11 s of outage');
  await page.evaluate(() => { fixture.failTasks = false; });
  await page.clock.runFor(5000);
  await page.waitForFunction(() => q('mood').textContent === 'Mochi is hungry');
  // Same after a later failure, even though the recovered data is unchanged.
  await fireChange(f => { f.failTasks = true; });
  assert.equal(await page.evaluate(() => q('mood').textContent), 'Mochi is confused');
  await page.evaluate(() => { fixture.failTasks = false; });
  await page.clock.runFor(5000);
  await page.waitForFunction(() => q('mood').textContent === 'Mochi is hungry');
}

async function reloadHideUnload(browser, errors) {
  const { page, load } = await openPage(browser, errors);
  // The host can run plugin.js again without unloading it first: still one Mochi, and the old copy stops reading.
  await load({});
  await page.evaluate(code => new Function(code)(), fs.readFileSync(path.resolve(__dirname, '../plugin.js'), 'utf8')); // own scope, like the host
  await page.waitForFunction(() => q('mood').textContent === 'Mochi is hungry');
  assert.equal(await page.locator('ridonculous-desk-pet').count(), 1);
  const readsBeforeTick = await page.evaluate(() => fixture.taskReads);
  await page.evaluate(() => fixture.hooks.dataChanged());
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => fixture.taskReads), readsBeforeTick + 1, 'only the new copy reads');
  assert.equal(await page.evaluate(() => fixture.buttons.length), 1, 'no second header button');
  await page.evaluate(() => fixture.buttons[0].onClick()); // the old copy's button hides the new Mochi
  assert.equal(await page.locator('ridonculous-desk-pet').isVisible(), false);

  // The header button hides Mochi and remembers it; unloading the plugin removes the overlay.
  await load({});
  const button = await page.evaluate(() => fixture.buttons.map(b => [b.label, b.icon]));
  assert.deepEqual(button, [['Show or hide Mochi', 'pets']]);
  await page.evaluate(() => fixture.buttons[0].onClick());
  assert.equal(await page.locator('ridonculous-desk-pet').isVisible(), false);
  assert.equal(await page.evaluate(() => localStorage.getItem('ridonculous-desk-pet-hidden')), '1');
  await load({ hidden: true });
  assert.equal(await page.locator('ridonculous-desk-pet').isVisible(), false);
  await page.evaluate(() => fixture.buttons[0].onClick());
  assert.equal(await page.locator('ridonculous-desk-pet').isVisible(), true);
  await page.evaluate(() => fixture.unload());
  assert.equal(await page.locator('ridonculous-desk-pet').count(), 0);
  const readsAtUnload = await page.evaluate(() => fixture.taskReads);
  await page.evaluate(() => fixture.hooks.dataChanged());
  assert.equal(await page.evaluate(() => fixture.taskReads), readsAtUnload, 'no reads after unload');
}

async function standaloneDemo(browser, errors) {
  // Standalone demo: a neglected pet perks up when fed.
  const demo = await browser.newPage();
  demo.on('pageerror', error => errors.push(error.message));
  await demo.goto(url);
  await demo.selectOption('#scenario', 'sulking');
  await demo.locator('ridonculous-desk-pet #mood', { hasText: 'Mochi is sulking' }).waitFor();
  await demo.click('#feed');
  await demo.locator('ridonculous-desk-pet #mood', { hasText: 'Nom nom!' }).waitFor();
  assert.match(await demo.locator('ridonculous-desk-pet #pet').getAttribute('class'), /content/);
  await demo.locator('ridonculous-desk-pet #pet').click({ button: 'right' });
  await demo.getByLabel('Snacks per day').fill('1');
  await demo.getByRole('button', { name: 'Save' }).click();
  await demo.locator('ridonculous-desk-pet #mood', { hasText: 'Mochi is overjoyed' }).waitFor();
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const errors = [];
  try {
    // Independent pages, so the parts that wait for retries don't hold up the rest.
    await Promise.all([moods, settings, pettingAndMoving, failedReads, reloadHideUnload, standaloneDemo].map(part => part(browser, errors)));
    assert.deepEqual(errors, []);
    console.log('PASS: desk pet overlay moods, day offset, feeding, archive, settings, habits, petting, moving, phone bar, error, hide/unload and demo');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
