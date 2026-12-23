// Opens the court with a fake Super Productivity and plays through it.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const file = path.resolve(__dirname, '../index.html');
const shot = name => path.join(os.tmpdir(), `procrastination-court-${name}.png`);
const DAY = 86400000;
const dayStr = days => { const d = new Date(Date.now() + days * DAY); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const docket = (dismissed = [], started) => JSON.stringify({ version: 1, dismissed, ...(started && { started }) });
const usual = [
  { id: 'a', title: 'Finally sort out my tax return', timeEstimate: 7200000, subTaskIds: [], isDone: false },
  { id: 'b', title: 'Give my personal website some love', timeEstimate: 5400000, subTaskIds: ['done-step', 'next'], isDone: false },
  { id: 'done-step', title: 'Old step', parentId: 'b', isDone: true },
  { id: 'next', title: 'Sketch the home page', parentId: 'b', isDone: false },
  { id: 'c', title: 'Make that dentist appointment', timeEstimate: 600000, isDone: false },
  { id: 'done', title: 'Already finished', isDone: true },
];

/** A page showing the court. In it, `fx` is the fake app: its tasks and saved docket, what it was asked to do, and switches to make it fail or wait. */
async function open(browser, errors, { tasks = usual, saved = null, today = dayStr(0), offset = 0, viewport = { width: 1280, height: 1000 }, storage = {}, ...context } = {}) {
  const page = await (await browser.newContext({ viewport, ...context })).newPage();
  page.setDefaultTimeout(15000); // many pages share the machine
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(({ storage, ...fixture }) => {
    if (!sessionStorage.seeded) { sessionStorage.seeded = 'yes'; Object.assign(localStorage, storage); }
    // Real Web Audio, only counted: voices started, voices still sounding, and the volume of the whole court.
    window.audio = { voices: 0, live: 0, gains: [], context: null };
    const NativeAudioContext = window.AudioContext;
    window.AudioContext = class extends NativeAudioContext {
      constructor(...args) { super(...args); audio.context = this; }
      createGain() { const node = super.createGain(); audio.gains.push(node); return node; }
      createOscillator() { const node = super.createOscillator(); audio.voices++; audio.live++; node.addEventListener('ended', () => audio.live--); return node; }
    };
    const find = id => fx.tasks.find(task => task.id === id), hooks = {};
    window.fx = { ...fixture, reads: 0, tracked: [], updates: [], adds: [], saves: [], fail: {}, hold: {}, release: {}, fire: name => hooks[name]() };
    const wait = name => fx.hold[name] && new Promise(resolve => { fx.release[name] = () => { delete fx.release[name]; resolve(); }; });
    window.PluginAPI = {
      registerHook: async (name, react) => { hooks[name] = react; },
      getTasks: async () => { fx.reads++; if (fx.fail.tasks) throw Error('Task read failed'); const copy = structuredClone(fx.tasks); await wait('read'); return copy; },
      getDayContext: async () => ({ todayStr: fx.today, startOfNextDayDiffMs: fx.offset }),
      loadSyncedData: async () => fx.saved,
      persistDataSynced: async value => { if (fx.fail.save) throw Error('Docket save failed'); fx.saved = value; fx.saves.push(value); },
      startTracking: async id => { if (fx.fail.start || find(id).isDone) throw Error('Cannot track'); fx.tracked.push(id); },
      updateTask: async (id, changes) => { if (fx.fail.update) throw Error('Update failed'); fx.updates.push([id, changes]); Object.assign(find(id), changes); },
      addTask: async data => {
        if (fx.fail.add) throw Error('Add failed');
        await wait('add');
        const id = 'created-' + fx.adds.length, parent = find(data.parentId);
        fx.adds.push(data); fx.tasks.push({ ...data, id, isDone: false, subTaskIds: [] }); (parent.subTaskIds ||= []).push(id);
        return id;
      },
    };
  }, { tasks, saved, today, offset, storage });
  // A made-up address, because Chromium can lose the storage of file:// pages when many are open.
  await page.route('http://localhost/court', route => route.fulfill({ path: file, contentType: 'text/html' }));
  await page.goto('http://localhost/court');
  await page.locator('#workspace:not([disabled])').waitFor({ state: 'attached' });
  const court = {
    page,
    text: selector => page.locator(selector).textContent(),
    visible: selector => page.locator(selector).isVisible(),
    focused: () => page.evaluate(() => { const at = document.activeElement; return at.id || at.dataset.taskId || at.dataset.verdict || at.dataset.plea; }),
    calls: () => page.evaluate(() => [fx.tracked, fx.updates, fx.adds, fx.saves]),
    docket: () => page.evaluate(() => JSON.parse(fx.saved)),
    says: text => page.locator('#notice').getByText(text, { exact: false }).waitFor(),
    openPicker: async () => {
      if (await court.visible('#picker')) return;
      await page.locator(await court.visible('#outcome') ? '#another' : await court.visible('#hearing') ? '#change-case' : '#call-case').click();
    },
    pick: async id => { await court.openPicker(); await page.locator(`[data-task-id="${id}"]`).click(); },
    plead: async (defense = 'big') => { await page.locator(`[data-plea="${defense}"]`).click(); await page.locator('#hear-verdict').click(); },
    rule: verdict => page.locator(`[data-verdict="${verdict}"]`).click(),
    /** Changes the fake app and lets its hook tell the court. */
    change: async (update, argument, hook = 'dataChanged') => {
      await page.evaluate(update, argument);
      const reads = await page.evaluate(hook => { const { reads } = fx; fx.fire(hook); return reads; }, hook);
      await page.waitForFunction(reads => fx.reads > reads && !syncing && !busy, reads);
    },
  };
  return court;
}
const nothing = [[], [], [], []];

/** Petting, sound that starts off, and choices that are remembered on this device. */
async function cats(browser, errors) {
  const { page, text, visible, calls, openPicker, pick } = await open(browser, errors);
  assert.equal(await visible('#demo'), false);
  assert.equal(await page.locator('.case-item').count(), 3, 'Only unfinished main tasks are tried');
  assert.equal(await page.locator('#sound').getAttribute('aria-pressed'), 'false');
  await page.locator('#pet-judge').click({ position: { x: 30, y: 40 } });
  assert.equal(await page.locator('#judge').getAttribute('data-voice'), 'meow');
  assert.equal(await page.locator('#pet-judge .pet-heart').count(), 1);
  assert.ok(await page.locator('#judge').evaluate(el => parseFloat(el.style.getPropertyValue('--lean-x')) < 0), 'Leans toward the touch');
  await page.waitForFunction(() => document.querySelector('#judge').dataset.voice === 'purr');
  assert.equal(await page.evaluate(() => audio.voices), 0, 'Silent until sound is enabled');
  await page.locator('#sound').click();
  assert.equal(await page.evaluate(() => audio.context.state), 'running');
  assert.deepEqual(await page.evaluate(() => [audio.voices, audio.gains[0].gain.value]), [1, 1], 'Enabling sound previews a meow');
  await page.locator('#pet-prosecutor').click(); await page.locator('#pet-judge').click();
  assert.equal(await page.evaluate(() => audio.voices), 3);
  await page.waitForFunction(() => audio.live === 1, null, { timeout: 1000 }); // a new voice replaces the previous one
  await page.locator('#sound').click();
  assert.equal(await page.evaluate(() => audio.gains[0].gain.value), 0, 'Mute immediately silences the output');
  await page.waitForFunction(() => audio.live === 0);
  await page.locator('#pet-prosecutor').click();
  assert.equal(await page.evaluate(() => audio.voices), 3, 'Muted scritches create no more audio');
  assert.deepEqual(await calls(), nothing);

  // Sound and paused animations are remembered. A remembered sound waits for the first click, as browsers require.
  await page.locator('#sound').click(); await page.locator('#motion').click(); await page.reload();
  await page.locator('#call-case').waitFor();
  assert.equal(await page.locator('#sound').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#motion').getAttribute('aria-pressed'), 'false');
  assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
  assert.equal(await page.evaluate(() => audio.context), null);
  assert.match(await text('#cat-caption'), /Welcome back/);
  await pick('a');
  await page.waitForFunction(() => audio.context?.state === 'running');
  await page.locator('[data-plea="big"]').click();
  await page.waitForFunction(() => audio.voices > 0);
  await page.locator('#sound').click(); await page.locator('#motion').click(); await page.reload();
  await page.locator('#call-case').waitFor();
  assert.equal(await page.locator('#sound').getAttribute('aria-pressed'), 'false');
  assert.equal(await page.locator('#motion').getAttribute('aria-pressed'), 'true');

  await page.evaluate(() => { window.AudioContext = class { constructor() { throw Error('Audio unavailable'); } }; });
  await page.locator('#sound').click();
  assert.match(await text('#notice'), /Sound is unavailable/);
  assert.equal(await page.locator('#sound').getAttribute('aria-pressed'), 'false');
  assert.equal(await page.locator('#sound').isEnabled(), true);
  // Both cats can be petted by keyboard without losing the defense or changing tasks.
  await pick('a'); await page.locator('[data-plea="big"]').click();
  for (const id of ['prosecutor', 'judge']) {
    await page.locator('#pet-' + id).focus(); await page.keyboard.press('Enter');
    assert.match(await text('#cat-caption'), /Purrmission|Scritches accepted/);
    assert.equal(await page.locator('[data-plea="big"]').getAttribute('aria-pressed'), 'true');
  }
  await page.locator('#motion').click();
  assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
  await openPicker();
  assert.deepEqual(await calls(), nothing);
}

/** The cats argue in turn, while the written defense and all task controls stay usable. */
async function debate(browser, errors) {
  const { page, text, visible, calls, openPicker, pick } = await open(browser, errors);
  const chatting = () => page.locator('[data-chat]').count();
  await page.locator('#sound').click(); await pick('a');
  await page.evaluate(() => addEventListener('click', () => { window.before = audio.voices; }, { capture: true, once: true }));
  await page.locator('[data-plea="big"]').click();
  for (const id of ['prosecutor', 'judge', 'prosecutor', 'judge']) {
    await page.waitForFunction(id => document.querySelector('#' + id).dataset.chat === 'speaking', id);
    assert.equal(await page.locator('.speech.is-speaking').getAttribute('data-cat'), id);
    assert.equal(await page.locator('#' + id).getAttribute('data-voice'), 'meow');
  }
  assert.equal(await page.evaluate(() => audio.voices - before), 4, 'Four distinct, alternating meows');
  await page.waitForFunction(() => !document.querySelector('[data-chat]') && audio.live === 0);
  assert.match(await text('#observation'), /mountain/);
  await page.locator('#hear-verdict').click();
  assert.equal(await page.locator('#prosecutor').getAttribute('data-chat'), 'speaking');
  await page.locator('[data-verdict="shrink"]').click();
  assert.equal(await visible('#small-step'), true, 'Controls never wait for the conversation');
  assert.equal(await chatting(), 0);
  await page.locator('#cancel-shrink').click(); await page.locator('#back').click();
  await page.locator('[data-plea="unclear"]').click(); await page.locator('#sound').click();
  const muted = await page.evaluate(() => audio.voices);
  await page.waitForTimeout(3600);
  assert.equal(await page.evaluate(() => audio.voices), muted, 'Muting cancels all queued replies');
  assert.equal(await chatting(), 0);
  await page.locator('[data-plea="boring"]').click();
  assert.equal(await page.locator('#prosecutor').getAttribute('data-chat'), 'speaking', 'Muted cats still have visual dialogue');
  await page.locator('#pet-judge').click();
  assert.equal(await chatting(), 0, 'Scritches interrupt the argument');
  await page.locator('[data-plea="big"]').click(); await openPicker();
  assert.equal(await chatting(), 0, 'Opening the picker stops the old case conversation');
  await page.keyboard.press('Escape');
  await page.locator('[data-plea="unclear"]').click();
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); });
  assert.equal(await chatting(), 0, 'Hidden views stop the conversation');
  assert.deepEqual(await calls(), nothing);
}

/** Renders every sound without playing it: audible, never clipped, and silent at the end. */
async function sounds(browser, errors) {
  const { page } = await open(browser, errors);
  const clips = await page.evaluate(async () => {
    const clips = [];
    for (const [kind, play] of Object.entries({
      judge: () => catSound('judge', { purring: true }), prosecutor: () => catSound('prosecutor', { purring: true }),
      question: () => catSound('judge', { line: 'Miau?' }), mew: () => catSound('prosecutor', { line: 'Mew?' }), long: () => catSound('prosecutor', { line: 'Miaaau!', tone: 1.12 }), gavel, sneeze,
    })) {
      const context = new OfflineAudioContext(1, 48000 * 3.4, 48000);
      audioContext = new Proxy(context, { get(target, key) {
        if (key === 'state') return 'running';
        const value = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) : value;
      } });
      soundEnabled = true; soundOutput = context.createGain(); soundOutput.connect(context.destination); catVoice = null;
      play();
      const samples = (await context.startRendering()).getChannelData(0);
      clips.push({ kind, samples: Array.from(samples, value => Math.round(value * 32767)) });
    }
    return clips;
  });
  for (const { kind, samples } of clips) {
    const peak = samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0) / 32767;
    assert.ok(peak > .05 && peak < .6, `${kind}: audible and never clipped (${peak})`);
    assert.ok(samples.slice(-9600).every(value => value === 0), `${kind}: ends in silence`);
    console.log(`Sound ${kind}: peak ${peak.toFixed(2)}`);
  }
  assert.notDeepEqual(clips[0].samples, clips[1].samples, 'Each cat has its own voice');
  const samples = clips.flatMap(clip => clip.samples), wav = Buffer.alloc(44 + samples.length * 2);
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(48000, 24); wav.writeUInt32LE(96000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((value, index) => wav.writeInt16LE(value, 44 + index * 2));
  fs.writeFileSync(path.join(os.tmpdir(), 'procrastination-court-sounds.wav'), wav);
}

/** Finding a case: search, keyboard, and leaving the picker without losing the hearing. */
async function choosing(browser, errors) {
  const { page, text, visible, focused, calls, openPicker } = await open(browser, errors);
  const pressed = () => page.locator('[data-plea="big"]').getAttribute('aria-pressed');
  await page.screenshot({ path: shot('welcome') });
  assert.equal(await visible('#picker'), false);
  await openPicker();
  assert.equal(await focused(), 'search');
  await page.locator('#search').fill('PERSONAL love');
  assert.deepEqual(await page.locator('.case-item strong').allTextContents(), ['Give my personal website some love']);
  await page.locator('#search').fill('no match');
  assert.match(await text('#empty'), /No matching/);
  await page.locator('#search').fill('');
  // Native buttons are keyboard operable; no task changes before an explicit verdict.
  await page.keyboard.press('ArrowDown');
  assert.equal(await focused(), 'a');
  await page.keyboard.press('End'); assert.equal(await focused(), 'c');
  await page.keyboard.press('Home'); await page.keyboard.press('ArrowUp'); assert.equal(await focused(), 'search');
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
  assert.equal(await visible('#pleading'), true);
  assert.equal(await visible('#picker'), false);
  assert.equal(await focused(), 'case-title');
  assert.equal(await page.locator('#hear-verdict').isDisabled(), true);
  await page.locator('[data-plea="big"]').focus(); await page.keyboard.press('Space');
  assert.match(await text('#observation'), /mountain/);
  assert.match(await text('#prosecution'), /trench coat/);
  await openPicker(); await page.locator('#search').fill('website'); await page.keyboard.press('Escape');
  await page.locator('#picker').waitFor({ state: 'hidden' });
  assert.equal(await focused(), 'change-case');
  assert.equal(await pressed(), 'true');
  await openPicker(); await page.mouse.click(4, 4);
  await page.locator('#picker').waitFor({ state: 'hidden' });
  assert.equal(await pressed(), 'true');
  // Each scene exposes one decision; moving back keeps the chosen defense and the draft.
  await page.screenshot({ path: shot('hearing') });
  await page.locator('#hear-verdict').click();
  assert.equal(await page.locator('.verdict.recommended').getAttribute('data-verdict'), 'shrink');
  assert.equal(await visible('#pleading'), false);
  await page.locator('[data-verdict="shrink"]').click();
  assert.equal(await visible('#ruling'), false, 'Ruling actions leave the drafting screen');
  assert.equal(await focused(), 'small-step');
  await page.locator('#small-step').fill('Find one receipt');
  await page.locator('#cancel-shrink').click(); assert.equal(await focused(), 'shrink');
  await page.locator('#back').click(); assert.equal(await focused(), 'big');
  assert.equal(await pressed(), 'true');
  await page.locator('#hear-verdict').click(); await page.locator('[data-verdict="shrink"]').click();
  assert.equal(await page.locator('#small-step').inputValue(), 'Find one receipt');
  assert.deepEqual(await calls(), nothing);
}

/** The docket shows how long each task has been avoided, the longest first. */
async function evidence(browser, errors) {
  const old = days => Date.now() - days * DAY, minutes = count => count * 60000;
  const court = await open(browser, errors, { tasks: [
    { id: 'planned', title: 'Planned for later', dueDay: dayStr(3), created: old(300) },
    { id: 'fresh', title: 'Added today', created: old(0) },
    { id: 'today', title: 'For today', dueDay: dayStr(0), created: old(40), timeEstimate: minutes(60) },
    { id: 'ancient', title: 'Learn to juggle', created: old(400), timeSpent: minutes(45) },
    { id: 'missed', title: 'Call the dentist', dueDay: dayStr(-1), created: old(2), timeEstimate: minutes(15) },
    { id: 'long-missed', title: 'Tax return', dueDay: dayStr(-4), dueWithTime: old(20), created: old(30), timeEstimate: minutes(150), timeSpent: 20000, subTaskIds: ['one', 'two', 'old'] },
    { id: 'one', title: 'Find the folder', parentId: 'long-missed' }, { id: 'two', title: 'Open it', parentId: 'long-missed' }, { id: 'old', title: 'Buy a folder', parentId: 'long-missed', isDone: true },
    { id: 'tomorrow', title: 'Pack', dueDay: dayStr(1), created: old(1) },
    { id: 'unknown', title: 'From an old version' },
  ].map(task => ({ isDone: false, ...task })) });
  const { page, text, change, pick, openPicker } = court;
  const rows = () => page.locator('.case-item').evaluateAll(list => list.map(row => [row.dataset.taskId, row.querySelector('.case-meta')?.textContent.replaceAll('\u00a0', ' ')]));
  assert.deepEqual(await rows(), [
    ['long-missed', 'Missed its court date 3 weeks ago · 2h 30m estimated · 2 steps left'], ['missed', 'Missed its court date yesterday · 15m estimated'],
    ['unknown', undefined], ['ancient', 'At large for 13 months · 45m served'], ['today', 'Court date is today · 1h estimated'], ['fresh', undefined],
    ['tomorrow', 'Court date is tomorrow'], ['planned', 'Court date in 3 days'],
  ]);
  await pick('ancient');
  assert.equal(await text('#case-number'), 'Case 004'); assert.equal(await text('#folder-case-number'), 'CASE 004');
  assert.equal(await text('#folder-title'), 'Learn to juggle');
  assert.equal(await text('#evidence'), 'At large for 13 months · 45m served');
  await pick('unknown'); assert.equal(await text('#evidence'), 'One task. A kinder next step.');
  // A new day in Super Productivity moves every court date.
  await change(today => { fx.today = today; fx.tasks.find(task => task.id === 'planned').dueWithTime = Date.now() + 864e5; }, dayStr(1), 'dayChange');
  await openPicker();
  assert.deepEqual((await rows()).filter(([id]) => ['missed', 'today', 'tomorrow', 'planned'].includes(id)).map(row => row[1]), ['Missed its court date 2 days ago · 15m estimated', 'Missed its court date yesterday · 1h estimated', 'Court date is today', 'Court date is today']);
  // With a day that starts at 4:00, two in the morning still belongs to the day before.
  const night = await open(browser, errors, { today: '2026-03-10', offset: 4 * 3600000, tasks: [[2, 'early'], [5, 'late']].map(([hour, id]) => ({ id, title: id, isDone: false, dueWithTime: new Date(2026, 2, 10, hour).getTime() })) });
  assert.deepEqual(await night.page.locator('.case-meta').allTextContents(), ['Missed its court date yesterday', 'Court date is today']);
}

/** Starting a case, and what happens once the task is really done. */
async function starting(browser, errors) {
  const court = await open(browser, errors), { page, text, visible, focused, calls, docket: saved, change, openPicker, pick, plead, rule } = court;
  await pick('a'); await plead('boring'); await rule('start');
  await page.locator('#outcome').waitFor();
  assert.deepEqual(await calls(), [['a'], [], [], [docket([], { case: 'a', task: 'a' })]]);
  assert.equal(await focused(), 'outcome-title');
  assert.equal(await text('#stamp'), 'Beginning granted');
  await page.locator('#hearing.cozy').waitFor();
  for (const id of ['judge', 'prosecutor']) assert.equal(await page.locator('#' + id).getAttribute('data-pose'), 'sleep');
  assert.equal(await text('#outcome-title'), 'Court is quietly rooting for you.');
  assert.equal(await visible('#case-title'), true, 'The task remains visible when the court rests');
  await page.screenshot({ path: shot('cozy') });
  await page.locator('#pet-prosecutor').click();
  await page.waitForFunction(() => document.querySelector('#prosecutor').dataset.pose === 'sleep');
  await openPicker(); await page.keyboard.press('Escape');
  assert.equal(await page.locator('#hearing').getAttribute('class'), 'cozy');
  // A failed update says so and marks nothing.
  await page.evaluate(() => { fx.fail.update = true; }); await page.locator('#finish').click(); await court.says('could not be marked done');
  assert.equal(await focused(), 'finish'); assert.equal((await saved()).started.task, 'a');
  await page.evaluate(() => { fx.fail.update = false; }); await page.locator('#finish').click();
  await page.locator('#outcome-title', { hasText: 'It’s done.' }).waitFor();
  assert.deepEqual((await calls())[1], [['a', { isDone: true }]]);
  assert.equal(await text('#stamp'), 'Case closed'); assert.equal(await focused(), 'outcome-title');
  assert.equal(await page.locator('.confetti i').count(), 36);
  assert.deepEqual(await saved(), { version: 1, dismissed: [] }, 'A finished case is forgotten');
  for (const id of ['start-step', 'finish', 'restart', 'go-on']) assert.equal(await visible('#' + id), false);
  await page.screenshot({ path: shot('closed') });

  // A parent starts its next unfinished child, never a completed one. Finished steps lead to the next move without another defense.
  await pick('b');
  assert.equal(await page.locator('#hearing.cozy, .confetti').count(), 0);
  await plead('boring');
  assert.match(await text('#start-description'), /Sketch the home page/);
  await rule('start'); await page.locator('#finish').waitFor();
  assert.equal(await page.evaluate(() => fx.tracked.at(-1)), 'next');
  await page.locator('#finish').focus();
  await change(() => { fx.tasks.find(task => task.id === 'next').isDone = true; }); // finished in the app
  assert.equal(await text('#stamp'), 'Step served'); assert.equal(await text('#step-title'), 'Sketch the home page');
  assert.equal(await focused(), 'outcome-title', 'The keyboard follows the vanished button');
  assert.equal(await page.locator('.confetti').count(), 0, 'Confetti is for finished cases');
  await page.locator('#go-on').click();
  assert.equal(await focused(), 'ruling-title'); assert.equal(await visible('#back'), false);
  assert.equal(await text('#ruling-kindness'), 'Every step is done.');
  // With every step done there is nothing to start: the case can be closed.
  assert.equal(await text('#start-title'), 'Close the case');
  await page.evaluate(() => { fx.tasks.push({ id: 'late', title: 'A late step', parentId: 'b', isDone: false }); fx.tasks.find(task => task.id === 'b').subTaskIds.push('late'); });
  await rule('start'); await court.says('just changed');
  assert.equal((await calls())[1].length, 1, 'A button that changed its meaning does nothing'); assert.equal(await text('#start-title'), 'Make a beginning');
  await change(() => { fx.tasks.find(task => task.id === 'late').isDone = true; });
  await rule('start'); await page.locator('#outcome-title', { hasText: 'It’s done.' }).waitFor();
  assert.deepEqual((await calls())[1].at(-1), ['b', { isDone: true }]);

  // Deciding against the task is a verdict, too. A failed start changes nothing.
  await pick('c'); await plead('boring');
  await page.evaluate(() => { fx.fail.start = true; }); await rule('start'); await court.says('could not be confirmed');
  assert.equal(await focused(), 'start'); assert.equal(await visible('#outcome'), false);
  await page.evaluate(() => { fx.fail.start = false; }); await rule('start'); await page.locator('#finish').waitFor();
  await change(() => { Object.assign(fx.tasks.find(task => task.id === 'c'), { isDone: true, doneOn: 5, wontDoOn: 5 }); });
  assert.equal(await text('#stamp'), 'Case dropped'); assert.equal(await text('#outcome-title'), 'You let it go.');
}

/** Coming back later: the court remembers what it started. */
async function resuming(browser, errors) {
  const started = { case: 'b', task: 'next' };
  const court = await open(browser, errors, { saved: docket(['c'], started) }), { page, text, visible, calls, change } = court;
  assert.equal(await page.locator('#hearing').getAttribute('class'), 'cozy');
  assert.equal(await text('#case-title'), 'Give my personal website some love'); assert.equal(await text('#step-title'), 'Sketch the home page');
  assert.equal(await page.evaluate(() => document.activeElement === document.body), true, 'Opening the court takes no focus');
  assert.deepEqual(await calls(), nothing, 'Looking changes nothing');
  await page.screenshot({ path: shot('resumed') });
  await page.locator('#restart').click(); await page.waitForFunction(() => fx.tracked.length === 1);
  assert.deepEqual((await calls())[0], ['next']); assert.equal(await visible('#restart'), false);
  // Another device starts a different case. The button still finishes what is on screen.
  await change(saved => { fx.saved = saved; }, docket(['c'], { case: 'a', task: 'a' }), 'persistedDataChanged');
  assert.equal(await text('#step-title'), 'Sketch the home page');
  await page.locator('#finish').click(); await page.locator('#go-on').waitFor();
  assert.deepEqual((await calls())[1], [['next', { isDone: true }]]);
  assert.deepEqual((await court.docket()).started, { case: 'a', task: 'a' });
  // A deleted task can be neither started nor finished.
  await page.evaluate(() => { fx.tasks = fx.tasks.filter(task => task.id !== 'b'); }); await change(() => {});
  assert.equal(await page.locator('#go-on').isDisabled(), true);

  const opened = async (options, look) => { const court = await open(browser, errors, options); await look(court); await court.page.close(); };
  const done = (id, extra) => usual.map(task => task.id === id ? { ...task, isDone: true, ...extra } : task);
  await Promise.all([
    opened({ saved: docket([], started), tasks: done('next') }, async ({ text, docket: saved }) => { assert.equal(await text('#stamp'), 'Step served', 'Finished while the court was closed'); assert.equal((await saved()).started, undefined); }),
    opened({ saved: docket([], { case: 'a', task: 'a' }), tasks: done('a') }, async ({ text, docket: saved }) => { assert.equal(await text('#stamp'), 'Case closed'); assert.equal((await saved()).started, undefined, 'It celebrates once'); }),
    opened({ saved: docket([], started), tasks: done('b') }, async ({ text }) => assert.equal(await text('#stamp'), 'Case closed', 'The whole task was finished, whatever its steps say')),
    opened({ saved: docket([], started) }, async ({ text, change }) => { await change(() => { fx.tasks.find(task => task.id === 'b').isDone = true; }); assert.equal(await text('#stamp'), 'Case closed', 'The same while the court is open'); }),
    opened({ saved: docket([], started), tasks: done('next', { doneOn: 7, wontDoOn: 7 }) }, async ({ text, visible }) => { assert.equal(await text('#stamp'), 'Step dropped'); assert.equal(await visible('#go-on'), true); }),
    ...[docket(['b'], started), docket([], { case: 'gone', task: 'gone' }), '{"version":1,"dismissed":[],"started":"nonsense"}', '{"version":1,"dismissed":[],"started":null}']
      .map(saved => opened({ saved }, async ({ visible }) => assert.equal(await visible('#welcome'), true, `Nothing to resume for ${saved}`))),
  ]);
}

/** Adding a small step keeps its literal title and the rest of the task, and says what it does to the times. */
async function shrinking(browser, errors) {
  const court = await open(browser, errors, { tasks: usual.map(task => task.id === 'a' ? { ...task, notes: 'Keep this note', timeSpent: 2700000 } : task) });
  const { page, text, visible, focused, calls, openPicker, pick, plead, rule } = court, submit = page.locator('#shrink-form button[type="submit"]');
  await page.evaluate(() => { fx.hold.add = true; });
  await pick('a'); await plead(); await rule('shrink');
  assert.equal(await text('#shrink-effect'), 'Adds a subtask with a 5-minute estimate. Notes and other steps stay as they are. Super Productivity adds up the times of a task’s steps, so its 2h estimate is replaced by these 5 minutes, and the 45m tracked so far move to this step, with the 5 minutes on top.');
  await page.locator('#small-step').fill('   '); await submit.click();
  assert.deepEqual((await calls())[2], []);
  const literalTitle = '<img src=x onerror=alert(1)> #tax @tomorrow 2h';
  await page.locator('#small-step').fill(literalTitle);
  await openPicker(); await page.locator('#close-picker').click();
  assert.equal(await page.locator('#small-step').inputValue(), literalTitle, 'Cancelling a case change preserves the draft');
  await submit.click(); await page.waitForFunction(() => fx.release.add);
  assert.equal(await page.locator('#workspace').evaluate(el => el.disabled), true);
  await page.evaluate(() => { document.querySelector('#shrink-form').dispatchEvent(new Event('submit', { cancelable: true })); fx.release.add(); });
  await page.locator('#outcome').waitFor();
  assert.deepEqual((await calls())[2], [{ title: literalTitle, parentId: 'a', timeEstimate: 3000000, isIgnoreShortSyntax: true }]);
  assert.equal(await page.evaluate(() => fx.tasks[0].notes), 'Keep this note');
  assert.equal(await text('#step-title'), literalTitle); assert.equal(await page.locator('img').count(), 0);
  await page.evaluate(() => { fx.fail.start = true; }); await page.locator('#start-step').click(); await court.says('Your small step was saved');
  assert.equal((await calls())[2].length, 1, 'A failed timer must not re-add the step');
  await page.evaluate(() => { fx.fail.start = false; }); await page.locator('#start-step').click(); await page.locator('#finish').waitFor();
  assert.equal(await visible('#start-step'), false); assert.equal(await focused(), 'outcome-title');
  assert.deepEqual((await calls())[0], ['created-0']);
  await pick('c'); await page.waitForTimeout(1900);
  assert.equal(await page.locator('#hearing.cozy').count(), 0, 'A previous verdict cannot turn a new hearing into a nap');
  assert.equal(await page.locator('#judge').getAttribute('data-pose'), 'welcome');
  // Only a first step replaces the task's own times.
  await pick('b'); await plead(); await rule('shrink');
  assert.equal(await text('#shrink-effect'), 'Adds a subtask with a 5-minute estimate. Notes and other steps stay as they are.');
  await page.locator('#small-step').fill('Pick a color'); await submit.click(); await page.waitForFunction(() => fx.release.add); await page.evaluate(() => fx.release.add()); await page.locator('#start-step').waitFor();
  assert.equal((await calls())[2][1].timeEstimate, 300000);
}

/** Dismissal is reversible plugin state, with no changes to any task. */
async function dismissing(browser, errors) {
  const court = await open(browser, errors), { page, visible, focused, calls, change, openPicker, pick, plead, rule } = court;
  const tasks = await page.evaluate(() => fx.tasks), dismissed = async () => (await court.docket()).dismissed;
  await pick('a'); await plead('irrelevant');
  await page.evaluate(saved => { fx.saved = saved; }, docket(['b'], { case: 'a', task: 'a' }));
  await rule('dismiss'); await page.locator('#outcome').waitFor();
  assert.deepEqual(await court.docket(), { version: 1, dismissed: ['b', 'a'] }, 'Preserve already-synced dismissals; a dismissed case is no longer waited for');
  assert.deepEqual(await page.evaluate(() => fx.tasks), tasks);
  await change(() => {});
  assert.equal(await page.locator('.case-item').count(), 1);
  // Opening the picker always starts on Open and never silently selects or reopens a task.
  await openPicker(); await page.locator('#dismissed-filter').click(); await page.keyboard.press('Escape'); await openPicker();
  assert.equal(await page.locator('#open-filter').getAttribute('aria-pressed'), 'true');
  assert.equal(await visible('#outcome'), true, 'Refreshing keeps the current ruling');
  await pick('c');
  assert.equal(await court.text('#case-title'), 'Make that dentist appointment');
  assert.deepEqual(await dismissed(), ['b', 'a']);
  await openPicker(); await page.locator('#dismissed-filter').click();
  assert.equal(await page.locator('.case-item').count(), 2);
  await page.evaluate(() => { fx.fail.save = true; }); await pick('a');
  await page.locator('#picker-status').getByText('The court couldn’t save this docket change.', { exact: false }).waitFor();
  assert.equal(await visible('#picker'), true, 'Reopen failures stay visible in the modal');
  assert.deepEqual(await dismissed(), ['b', 'a']);
  await page.evaluate(() => { fx.fail.save = false; }); await pick('a'); await page.locator('#hearing').waitFor();
  assert.deepEqual(await dismissed(), ['b']);
  assert.equal(await page.locator('#open-filter').getAttribute('aria-pressed'), 'true');
  // Failed writes do not pretend to succeed or discard the user's form input.
  await plead('irrelevant'); await page.evaluate(() => { fx.fail.save = true; }); await rule('dismiss');
  await court.says('The court couldn’t save this docket change.');
  assert.equal(await focused(), 'dismiss', 'Keyboard focus survives a failed action');
  assert.equal(await visible('#outcome'), false); assert.deepEqual(await dismissed(), ['b']);
  await rule('shrink'); await page.locator('#small-step').fill('Find one document');
  await page.evaluate(() => { fx.fail.add = true; }); await page.locator('#shrink-form button[type="submit"]').click();
  await court.says('The new step could not be confirmed');
  assert.equal(await page.locator('#small-step').inputValue(), 'Find one document');
  await page.locator('#cancel-shrink').click(); await page.locator('#back').click(); await plead('boring');
  assert.equal(await visible('#shrink-form'), false);
  const [tracked, updates, adds] = await calls(); assert.deepEqual([tracked, updates, adds], [[], [], []]);
}

/** A task that was completed, deleted, moved or dismissed elsewhere receives no ruling. */
async function elsewhere(browser, errors) {
  const refused = async ({ page, visible, calls }) => { assert.equal(await visible('#outcome'), false); assert.deepEqual((await calls()).slice(0, 3), [[], [], []]); await page.close(); };
  const changes = {
    complete: () => { fx.tasks[0].isDone = true; }, delete: () => { fx.tasks.shift(); }, reparent: () => { fx.tasks[0].parentId = 'b'; },
  };
  await Promise.all(Object.values(changes).map(async change => {
    const court = await open(browser, errors); await court.pick('a'); await court.plead();
    await court.page.evaluate(change); await court.rule('start'); await court.says('This task was completed'); await refused(court);
  }));
  // Each change and click happens in one step so no background refresh can slip in between.
  const dismissAndClick = (page, selector) => page.evaluate(([selector, saved]) => { fx.saved = saved; document.querySelector(selector).click(); }, [selector, docket(['c'])]);
  const hearing = async () => { const court = await open(browser, errors); await court.pick('c'); await court.plead(); return court; };
  const draft = async court => { await court.rule('shrink'); await court.page.locator('#small-step').fill('Look up the number'); };
  await Promise.all([
    async () => { const court = await hearing(); await dismissAndClick(court.page, '[data-verdict="start"]'); await court.says('no longer open'); await refused(court); },
    async () => {
      const court = await hearing(); await draft(court); await dismissAndClick(court.page, '#shrink-form button[type="submit"]'); await court.says('no longer open');
      assert.equal(await court.page.locator('#small-step').inputValue(), 'Look up the number', 'The draft is kept'); await refused(court);
    },
    async () => { // a new small step cannot be started once its case was dismissed elsewhere
      const court = await hearing(); await draft(court); await court.page.locator('#shrink-form button[type="submit"]').click(); await court.page.locator('#start-step').waitFor();
      await dismissAndClick(court.page, '#start-step'); await court.says('dismissed in the meantime'); assert.deepEqual((await court.calls())[0], []);
    },
    async () => { // dismissing a case that was already dismissed elsewhere simply succeeds
      const court = await hearing(); await dismissAndClick(court.page, '[data-verdict="dismiss"]'); await court.page.locator('#outcome').waitFor(); assert.deepEqual((await court.docket()).dismissed, ['c']);
    },
    async () => { // reopening a case whose task finished elsewhere explains why and leaves the docket unchanged
      const { page, openPicker, docket: saved } = await open(browser, errors, { saved: docket(['c']) }); await openPicker(); await page.locator('#dismissed-filter').click();
      await page.locator('[data-task-id="c"]').waitFor();
      await page.evaluate(() => { fx.tasks.find(task => task.id === 'c').isDone = true; document.querySelector('[data-task-id="c"]').click(); });
      await page.locator('#picker-status').getByText('can’t be reopened', { exact: false }).waitFor();
      assert.deepEqual((await saved()).dismissed, ['c'], 'A failed reopen keeps the docket');
    },
  ].map(check => check()));
}

/** Reads fail closed; saved data that can't be read is never overwritten. An empty docket is a peaceful day. */
async function savedData(browser, errors) {
  const court = await open(browser, errors), { page, text, visible, calls, change, openPicker, pick, plead, rule } = court;
  const retry = () => page.evaluate(() => initialize());
  for (const raw of ['not json', '{"version":99,"dismissed":[]}', '{"version":1,"dismissed":[42]}']) {
    await page.evaluate(raw => { fx.saved = raw; }, raw); await retry(); await court.says('It has not been overwritten.');
    assert.equal(await page.locator('#workspace').evaluate(el => el.disabled), true);
  }
  await page.evaluate(() => { fx.saved = null; }); await page.waitForFunction(() => ready, null, { timeout: 5000 }); // it retries by itself
  await pick('a'); await plead('irrelevant'); await page.evaluate(() => { fx.saved = 'not json'; }); await rule('dismiss');
  await court.says('It has not been overwritten.');
  assert.deepEqual(await calls(), nothing);
  await page.evaluate(() => { fx.saved = null; fx.fail.tasks = true; }); await retry(); await court.says('Task read failed');
  assert.equal(await page.locator('#workspace').evaluate(el => el.disabled), true);
  await page.evaluate(() => { fx.fail.tasks = false; }); await retry(); assert.equal(await visible('#welcome'), true);

  const tasks = await page.evaluate(() => fx.tasks);
  await change(() => { fx.tasks = []; });
  assert.match(await text('#empty'), /No unfinished main tasks/);
  assert.equal(await text('#welcome-title'), 'Nothing before the court.');
  assert.equal(await page.locator('#judge').getAttribute('data-pose'), 'sleep');
  await page.screenshot({ path: shot('empty') });
  await change(tasks => { fx.tasks = tasks; }, tasks);
  assert.equal(await page.locator('#judge').getAttribute('data-pose'), 'welcome');
  await change(saved => { fx.saved = saved; }, docket(['a', 'b', 'c']), 'persistedDataChanged');
  assert.equal(await page.locator('#prosecutor').getAttribute('data-pose'), 'sleep');
  await openPicker(); await page.locator('#dismissed-filter').click(); await page.locator('[data-task-id="a"]').click();
  await page.locator('#hearing').waitFor();
  assert.equal(await page.locator('#judge').getAttribute('data-pose'), 'welcome');
}

/** Live updates keep the hearing, the draft and the keyboard position instead of resetting the court. */
async function liveChanges(browser, errors) {
  const court = await open(browser, errors), { page, text, visible, focused, calls, change, openPicker, pick, plead, rule } = court;
  const title = expected => page.waitForFunction(expected => document.querySelector('#case-title').textContent === expected, expected), locked = value => page.waitForFunction(value => document.querySelector('#case-controls').disabled === value, value);
  await pick('a');
  assert.equal(await page.getByRole('heading', { name: 'Finally sort out my tax return', level: 1 }).count(), 1);
  assert.match(await text('#hearing-phase'), /Make your case/);
  await plead(); await rule('shrink'); await page.locator('#small-step').fill('Keep this unfinished draft');
  await page.evaluate(() => { fx.tasks[0].title = 'A smaller, renamed tax task'; fx.tasks.push({ id: 'new', title: 'A newly added case', isDone: false }); fx.fire('dataChanged'); });
  await title('A smaller, renamed tax task');
  assert.equal(await page.locator('#small-step').inputValue(), 'Keep this unfinished draft');
  assert.equal(await focused(), 'small-step');
  await openPicker(); await page.locator('[data-task-id="b"]').focus();
  await page.evaluate(() => { window.focusedRow = document.activeElement; });
  await change(() => { fx.tasks[0].timeSpent = 1000; });
  assert.equal(await page.evaluate(() => document.activeElement === focusedRow && focusedRow.isConnected), true, 'Timer ticks do not rebuild the list');
  await page.evaluate(() => { fx.tasks.push({ id: 'newer', title: 'Another new case', isDone: false }); fx.fire('dataChanged'); });
  await page.locator('[data-task-id="newer"]').waitFor();
  assert.equal(await focused(), 'b');
  await page.keyboard.press('Escape'); await page.locator('#small-step').focus();
  await page.evaluate(() => { fx.tasks[0].isDone = true; fx.fire('dataChanged'); }); await locked(true);
  assert.equal(await page.locator('#small-step').inputValue(), 'Keep this unfinished draft');
  assert.equal(await page.locator('#change-case').isEnabled(), true);
  assert.equal(await focused(), 'change-case', 'A disabled draft hands keyboard focus to case selection');
  await court.says('no longer open');
  await page.evaluate(() => { fx.tasks[0].isDone = false; fx.fire('dataChanged'); }); await locked(false);
  assert.equal(await text('#notice'), '');
  await page.evaluate(saved => { fx.saved = saved; fx.fire('persistedDataChanged'); }, docket(['a'])); await locked(true);
  await page.evaluate(() => { fx.saved = null; fx.fire('persistedDataChanged'); }); await locked(false);
  assert.deepEqual(await calls(), nothing);
  await page.evaluate(() => { fx.fail.tasks = true; fx.fire('dataChanged'); });
  await court.says('The court will retry automatically.');
  assert.equal(await page.locator('#small-step').inputValue(), 'Keep this unfinished draft');
  assert.equal(await page.locator('#workspace').evaluate(el => el.disabled), false);
  await page.evaluate(() => { fx.fail.tasks = false; });
  await page.waitForFunction(() => !document.querySelector('#notice').textContent, null, { timeout: 6000 });
  // A running timer makes the host fire dataChanged every second; those bursts must not re-read every time.
  const burstReads = await page.evaluate(async () => {
    const before = fx.reads;
    for (let tick = 0; tick < 10; tick++) { fx.tasks[0].timeSpent = 2000 + tick; fx.fire('dataChanged'); await new Promise(resolve => setTimeout(resolve, 150)); }
    return fx.reads - before;
  });
  assert.ok(burstReads >= 1 && burstReads <= 2, `A burst of 10 hooks over 1.5 s reads once or twice (read ${burstReads} times)`);
  await page.evaluate(() => { fx.tasks[0].title = 'Renamed after a burst'; fx.fire('dataChanged'); }); await title('Renamed after a burst');
  // A slow read from before an action cannot bring back what that action already knows better.
  await page.evaluate(() => { fx.hold.read = true; fx.fire('dataChanged'); });
  await page.waitForFunction(() => fx.release.read);
  await page.evaluate(() => { fx.hold.read = false; fx.hold.add = true; fx.tasks[0].title = 'Renamed once more'; });
  await page.locator('#shrink-form button[type="submit"]').click(); await page.waitForFunction(() => fx.release.add);
  assert.equal(await page.locator('#change-case').isDisabled(), true, 'Navigation is locked during a task write');
  assert.equal(await page.locator('#sound').isEnabled(), true, 'Mute remains available while a task action is pending');
  assert.equal(await page.locator('#motion').isEnabled(), true);
  await page.evaluate(() => { fx.release.add(); }); await page.locator('#outcome').waitFor();
  assert.equal(await page.evaluate(async () => { fx.release.read(); await new Promise(resolve => setTimeout(resolve, 20)); return document.querySelector('#case-title').textContent; }), 'Renamed once more');
  await page.waitForFunction(() => !syncing && tasks.some(task => task.id === 'created-0'));
  assert.equal(await text('#step-title'), 'Keep this unfinished draft');
  assert.equal((await calls())[2].length, 1); assert.equal(await visible('#outcome'), true);
}

/** Long and untrusted titles remain text, and every stage fits narrow and wide views. */
const layout = sizes => async (browser, errors) => {
  const long = '<svg onload=alert(1)> ' + 'UnbrokenTaskTitle'.repeat(15);
  const { page, text, openPicker, pick, plead, rule } = await open(browser, errors, { reducedMotion: 'reduce', tasks: usual.map(task => ['a', 'next'].includes(task.id) ? { ...task, title: long, timeSpent: 5400000, dueDay: '2020-01-01' } : task) });
  const fits = (what, width) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth).then(extra => assert.equal(extra, 0, `No horizontal overflow at ${width}px, ${what}`));
  await pick('a');
  assert.match(await text('#case-title'), /^<svg onload=/); assert.equal(await page.locator('#case-title svg').count(), 0);
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height }); await openPicker();
    for (const id of ['picker', 'close-picker', 'search']) { const box = await page.locator('#' + id).boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= height, `#${id} stays inside ${width}×${height}`); }
    await pick('b'); await fits('case', width);
    const bar = await page.locator('.court-tools').boundingBox();
    assert.ok(bar.y >= 0 && bar.y + bar.height <= height, 'Selecting a case keeps the top bar in view');
    for (const id of ['hearing-phase', 'change-case', 'sound', 'motion']) {
      const control = await page.locator('#' + id).boundingBox();
      assert.ok(control.x >= bar.x && control.x + control.width <= bar.x + bar.width + 1 && control.y >= bar.y && control.y + control.height <= bar.y + bar.height + 1, `#${id} stays in the toolbar at ${width}px`);
      if (id !== 'hearing-phase') assert.ok(control.height >= 44, `#${id}: comfortable touch target`);
    }
    for (const id of ['prosecutor', 'judge']) {
      const bubble = await page.locator(`.speech[data-cat="${id}"]`).boundingBox(), cat = await page.locator('#pet-' + id).boundingBox();
      assert.ok(bubble.y + bubble.height <= cat.y, 'Written dialogue sits above its cat');
      assert.ok(Math.abs(bubble.x + bubble.width / 2 - cat.x - cat.width / 2) < 2, 'Bubble tail points to the correct cat');
    }
    await page.screenshot({ path: shot(width), fullPage: true });
    await plead(); await fits('ruling with a long step', width);
    assert.match(await text('.court-tools'), /Choose your ruling/);
    await rule('shrink'); await fits('step', width); await pick('a'); await fits('long case', width);
    await plead('boring'); await rule('start'); await page.locator('#hearing.cozy').waitFor(); await fits('started', width);
  }
};

/** The entrance never gates a choice. Reduced motion and small screens lose nothing but movement. */
async function entrance(browser, errors) {
  const { page, text, visible, focused, calls, pick, change } = await open(browser, errors);
  await pick('a');
  assert.equal(await focused(), 'case-title');
  assert.equal(await page.locator('#hearing-stage').evaluate(el => getComputedStyle(el, '::before').animationName), 'curtain-left');
  assert.equal(await page.locator('#prosecutor').getAttribute('data-pose'), 'arrival');
  await page.screenshot({ path: shot('curtains') });
  await page.locator('[data-plea="big"]').click();
  assert.equal(await page.locator('#hear-verdict').isEnabled(), true, 'Defense choices work during the entrance');
  assert.equal(await page.locator('#hearing-stage.opening').count(), 0, 'Choosing a defense clears the opening curtains');
  await page.locator('#hear-verdict').click(); assert.equal(await visible('#ruling'), true);
  await pick('c'); await change(() => { fx.tasks.find(task => task.id === 'c').title = 'Call the dentist'; }); assert.equal(await text('#case-title'), 'Call the dentist');
  assert.deepEqual(await calls(), nothing);
  await page.emulateMedia({ reducedMotion: 'reduce' }); await pick('b');
  assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
  assert.equal(await page.locator('#hearing-stage').evaluate(el => getComputedStyle(el, '::before').animationName), 'none');
  assert.equal(await page.locator('.blink').evaluate(el => getComputedStyle(el).animationName), 'none');
  assert.equal(await page.locator('#motion').isDisabled(), true);
}

/** Decoration for people who keep changing their mind, and for a court at rest. */
async function details(browser, errors) {
  const { page, text, pick, rule } = await open(browser, errors, { viewport: { width: 390, height: 844 } }), pose = () => page.locator('#prosecutor').getAttribute('data-pose');
  assert.ok(await page.locator('#call-case').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight), 'Welcome action fits on a small screen');
  await pick('a');
  for (const defense of ['big', 'unclear', 'boring', 'irrelevant', 'big']) { await page.locator(`[data-plea="${defense}"]`).click(); assert.notEqual(await pose(), 'sneeze'); }
  await page.locator('[data-plea="unclear"]').click();
  assert.equal(await pose(), 'sneeze'); assert.match(await text('#cat-caption'), /Achoo/);
  await page.locator('#hear-verdict').click();
  assert.notEqual(await pose(), 'sneeze', 'The next action cancels the surprise');
  for (const defense of ['unclear', 'big', 'boring', 'irrelevant']) {
    if (defense !== 'unclear') { await page.locator('#back').click(); await page.locator(`[data-plea="${defense}"]`).click(); await page.locator('#hear-verdict').click(); }
    assert.equal(await page.locator('[data-defense-art]:not([hidden])').count(), 1);
    assert.equal(await page.locator('[data-defense-art]:not([hidden])').getAttribute('data-defense-art'), defense);
    assert.ok((await text('#ruling-kindness')).length > 10);
  }
  await rule('start'); await page.locator('#hearing.cozy').waitFor();
  const peek = await page.locator('#judge .nap-open').evaluate(el => {
    const animation = el.getAnimations().find(animation => animation.animationName === 'peek');
    animation.pause(); animation.currentTime = 47000 * .95; return getComputedStyle(el).opacity;
  });
  assert.equal(peek, '1', 'A silent check-in opens one eye');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await page.locator('#judge .nap-open').evaluate(el => getComputedStyle(el).opacity), '0');
  assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
}

/** The page also works on its own, without Super Productivity, the network or browser storage. */
async function demo(browser, errors) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } }), url = pathToFileURL(file).href, requests = [];
  page.setDefaultTimeout(5000);
  page.on('request', request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url); await page.locator('#demo').waitFor();
  assert.doesNotMatch(await page.locator('#cat-caption').textContent(), /Welcome back/);
  await page.locator('#call-case').click(); await page.locator('.case-item').first().click();
  await page.locator('[data-plea="big"]').click(); await page.locator('#hear-verdict').click(); await page.locator('[data-verdict="shrink"]').click();
  await page.locator('#small-step').fill('Find the tax folder'); await page.locator('#shrink-form button[type="submit"]').click();
  await page.locator('#start-step').click();
  await page.locator('#outcome-copy').getByText('No real tasks', { exact: false }).waitFor();
  await page.locator('#hearing.cozy').waitFor(); await page.screenshot({ path: shot('mobile'), fullPage: true, animations: 'disabled' });
  await page.locator('#finish').click(); await page.locator('#go-on').click(); await page.locator('#start-title', { hasText: 'Close the case' }).waitFor();
  await page.locator('[data-verdict="start"]').click(); await page.locator('#outcome-title', { hasText: 'It’s done.' }).waitFor();
  await page.reload(); await page.locator('#call-case').waitFor();
  assert.equal(await page.locator('.case-item').count(), 5, 'Changes reset on reload');
  assert.match(await page.locator('#cat-caption').textContent(), /Welcome back/);
  assert.deepEqual(requests, []);
  const sealed = await browser.newPage(); sealed.on('pageerror', error => errors.push(error.message));
  await sealed.addInitScript(() => { for (const name of ['sessionStorage', 'localStorage']) Object.defineProperty(window, name, { get() { throw Error('Storage blocked'); } }); });
  await sealed.goto(url); await sealed.locator('#call-case').click(); assert.equal(await sealed.locator('.case-item').count(), 5);
  await sealed.keyboard.press('Escape'); await sealed.locator('#motion').click(); assert.equal(await sealed.evaluate(() => document.getAnimations().length), 0);
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const errors = [];
  try {
    // Independent pages, so they can run at the same time; in two rounds, because the conversation tests need a responsive machine.
    await Promise.all([cats, debate, choosing, details].map(part => part(browser, errors)));
    await Promise.all([
      sounds, evidence, starting, resuming, shrinking, dismissing, elsewhere, savedData, liveChanges, entrance,
      layout([[280, 844], [320, 900]]), layout([[390, 844], [650, 900]]), layout([[768, 900], [844, 390]]), layout([[950, 900], [1280, 900]]),
    ].map(part => part(browser, errors)));
    await demo(browser, errors);
    assert.deepEqual(errors, []);
    console.log(`PASS: petting and sounds, debate, docket order and dates, verdicts, finishing and resuming, honest step times, task safety, saved data, live changes, 8 responsive sizes, reduced motion, and demo. Screenshots: ${shot('hearing')}, ${shot('cozy')}, ${shot('closed')}, ${shot(390)}`);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
