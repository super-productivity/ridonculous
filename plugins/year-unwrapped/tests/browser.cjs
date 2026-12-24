// Facts, flow and layout checks against a fake plugin API, plus the standalone demo. Usage: node tests/browser.cjs
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const url = pathToFileURL(path.resolve(__dirname, '../index.html')).href;

/** Runs in the page before the plugin: a year of tasks picked to trip up naive counting. */
function installFakeApi({ todayStr = '2026-12-23', scenario = 'full' }) {
  const MIN = 60000, HOUR = 60 * MIN;
  const at = (...args) => new Date(...args).getTime(); // local time, month is 0-based
  let n = 0;
  const task = (title, doneOn, rest = {}) => ({ id: `t${n++}`, title, created: (doneOn || at(2026, 5, 1)) - HOUR, isDone: Boolean(doneOn), doneOn, timeEstimate: 0, timeSpent: 0, timeSpentOnDay: {}, subTaskIds: [], ...rest });
  const active = [], archived = [];
  if (scenario === 'full') {
    // Longest goodbye crosses the new year; the older repeating task must not win.
    archived.push(task('Cancel gym', at(2026, 2, 1, 12), { created: at(2025, 10, 21, 12) }));
    archived.push(task('Repeat me', at(2026, 3, 1, 12), { created: at(2024, 0, 1), repeatCfgId: 'r1' }));
    // Same repeating task under changing titles: 6 in total.
    for (let i = 0; i < 5; i++) archived.push(task(`Standup #${i}`, at(2026, 4, 4 + i, 9), { repeatCfgId: 'r1' }));
    // The parent's time already includes its subtasks: 10h in 2026 and 5h in 2025, not double.
    const spent = { '2025-12-30': 5 * HOUR, '2026-01-05': 6 * HOUR, '2026-01-06': 4 * HOUR };
    active.push(task('<img src=x onerror="window.hacked=1"> website', null, { id: 'parent', subTaskIds: ['child'], timeEstimate: MIN, timeSpent: 15 * HOUR, timeSpentOnDay: spent }));
    active.push(task('Child', at(2026, 0, 6, 15), { id: 'child', parentId: 'parent', timeSpent: 15 * HOUR, timeSpentOnDay: spent }));
    // Biggest lie: 1m → 10m is a larger ratio but too small to count.
    archived.push(task('Quick fix', at(2026, 6, 1, 12), { timeEstimate: 15 * MIN, timeSpent: 90 * MIN, timeSpentOnDay: { '2026-07-01': 90 * MIN } }));
    archived.push(task('Tiny', at(2026, 6, 2, 12), { timeEstimate: MIN, timeSpent: 10 * MIN, timeSpentOnDay: { '2026-07-02': 10 * MIN } }));
    // 04:45 is an early riser, not a night owl. The day starts at 04:00: 02:30 on New Year's Day still belongs to 2026, and is later than 23:30.
    archived.push(task('Morning run', at(2026, 5, 3, 4, 45)));
    archived.push(task('Late', at(2026, 7, 1, 23, 30)));
    archived.push(task('Very late', at(2027, 0, 1, 2, 30)));
    // Peak day: four finished, and four "Won't do" that must not count.
    for (let i = 0; i < 4; i++) archived.push(task(`Peak ${i}`, at(2026, 8, 9, 10 + i), i === 0 ? { repeatCfgId: 'r2' } : {}));
    for (let i = 0; i < 9; i++) { const doneOn = at(2026, 9, 9, 10, i); archived.push(task(`Nope ${i}`, doneOn, { wontDoOn: doneOn })); }
    // Ticked with its parent, or archived unfinished by an older app version: one tick, one task.
    const together = at(2026, 1, 2, 12);
    archived.push(task('Big one', together, { id: 'big', subTaskIds: ['swept'] }), task('Never done', together, { id: 'swept', parentId: 'big' }));
    // Restored from the archive: listed twice, finished once.
    archived.push(task('Restored', at(2026, 10, 2, 12), { id: 'restored' }));
    active.push(task('Restored', at(2026, 10, 2, 12), { id: 'restored' }));
    archived.push(task('Last year', at(2025, 5, 5, 12)));
  }
  if (scenario === 'names') {
    // Blank subtasks, one name under several parents, and an estimate that was nearly right.
    for (let i = 0; i < 6; i++) active.push(task('Write tests', at(2026, 1, 2 + i, 12)));
    for (let i = 0; i < 3; i++) active.push(task(i ? 'Named' + i : ' ', at(2026, 3, 1, 12, i)));
    active.push(task('', at(2026, 4, 4, 23, 50)));
    active.push(task('Honest', at(2026, 4, 5, 12), { timeEstimate: 10 * HOUR, timeSpent: 10.25 * HOUR }));
  }
  if (scenario === 'single') active.push(task('Only one', at(2026, 5, 1, 12)));
  window.calls = [];
  window.answers = { getTasks: () => active, getArchivedTasks: () => archived, getDayContext: () => ({ todayStr, startOfNextDayDiffMs: 4 * HOUR }) };
  // Any other method would throw, so this also proves the plugin only reads.
  window.PluginAPI = Object.fromEntries(Object.keys(window.answers).map(name => [name, async () => { window.calls.push(name); return structuredClone(await window.answers[name]()); }]));
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const errors = [];
  const open = async (options = {}, contextOptions = {}, prepare) => {
    const context = await browser.newContext({ viewport: { width: 1000, height: 800 }, reducedMotion: 'reduce', timezoneId: 'Europe/Berlin', permissions: ['clipboard-read', 'clipboard-write'], ...contextOptions });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', error => errors.push(error.message));
    if (options) await page.addInitScript(installFakeApi, options);
    await prepare?.(page);
    await page.goto(url);
    return page;
  };
  const loaded = page => page.locator('#stage:not([aria-busy])').waitFor();
  const text = (page, selector) => page.locator(selector).innerText();
  const reveal = async (page, key) => {
    await page.locator(`.present[data-present="${key}"]`).click();
    const story = { title: await text(page, '#reveal-title'), figure: await text(page, '.figure'), all: (await text(page, '.story')).replace(/\s+/g, ' ') };
    assert.equal(await page.evaluate(() => document.activeElement.id), 'reveal-title', 'focus moves to the opened present');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.present), key, 'Escape returns to the present');
    return story;
  };
  try {
    // --- Facts ---
    let page = await open();
    await loaded(page);
    assert.equal(await text(page, '#title'), 'Your 2026, unwrapped');
    assert.equal(await page.locator('.present').count(), 6);
    assert.equal(await text(page, '#lede'), 'Six presents from past you. Everything inside is true.');
    const goodbye = await reveal(page, 'goodbye');
    assert.equal(goodbye.figure, '100 days');
    assert.match(goodbye.all, /“Cancel gym” Added November 21, 2025 Done March 1 Mercury went/);
    const hole = await reveal(page, 'hole');
    assert.equal(hole.figure, '10h', 'only this year, and subtask time is not counted twice');
    assert.match(hole.all, /86% of all the time you tracked “<img src=x onerror="window.hacked=1"> website” .*50 km instead\. And it still isn’t finished\./);
    const peak = await reveal(page, 'peak');
    assert.equal(peak.figure, '4 tasks', '“Won’t do” is not an achievement');
    assert.match(peak.all, /finished on Wednesday, September 9 Peak 1 Peak 2 Peak 3 and 1 more/, 'routine comes last');
    const lie = await reveal(page, 'lie');
    assert.equal(lie.figure, '6×', 'neither the parent nor the nine-minute overrun wins');
    assert.match(lie.all, /“Quick fix” You said 15m It took 1h 30m Optimism/);
    const groundhog = await reveal(page, 'groundhog');
    assert.equal(groundhog.figure, '6 times', 'repeats are matched by their repeat setting, not their title');
    assert.match(groundhog.all, /“Standup #4”/);
    const night = await reveal(page, 'night');
    assert.equal(night.figure.replace(/\s/g, ' '), '2:30 AM');
    assert.match(night.all, /on the night of December 31, you were ticking off “Very late” Nothing good/);
    assert.equal(await page.evaluate(() => window.hacked), undefined);
    assert.equal(await page.locator('#lights').getAttribute('aria-label'), '6 of 6 presents unwrapped');
    assert.equal(await page.locator('.light.on').count(), 6);

    // --- Receipt ---
    await page.locator('#to-receipt').click();
    const receipt = (await text(page, '.receipt')).replace(/\s+/g, ' ');
    // Finished: goodbye 1, repeats 6, child 1, quick + tiny 2, early 1, late 2, peak 4, big one 1, restored 1 = 19.
    assert.match(receipt, /Your 2026 in tasks Served by: Past You Tasks finished 19 Time tracked 11h 40m Longest goodbye 100 days Black hole 10h Peak you 4 tasks Biggest lie 6× Groundhog day 6× Night shift 2:30 AM Returned unopened 9 TOTAL SO FAR 357 days/);
    assert.doesNotMatch(receipt, /website|Quick fix|Cancel gym|Very late|Standup/, 'no task titles on the shareable receipt');
    await page.locator('#copy').click();
    await page.locator('#copy', { hasText: 'Copied' }).waitFor();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(copied, /^GIFT RECEIPT: my 2026 in tasks\nTasks finished \.+ 19\n[^]*\nTOTAL SO FAR \.+ 357 days\nNo refunds\. No exchanges\.$/);
    assert.doesNotMatch(copied, /website|Quick fix|Cancel gym|Very late|Standup/);
    await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(Error('denied')); });
    await page.locator('#copy').click();
    await page.locator('#copy', { hasText: 'Couldn’t copy' }).waitFor();
    await page.locator('#rewrap').click();
    assert.equal(await page.locator('.present.opened').count(), 0);
    assert.equal(await page.locator('#pile-actions').isVisible(), false);

    // --- One present after another, straight to the receipt ---
    await page.locator('.present').nth(1).click();
    for (let i = 0; i < 5; i++) { assert.equal(await text(page, '#next'), 'Unwrap the next one'); await page.locator('#next').click(); }
    assert.equal(await text(page, '#next'), 'Print the gift receipt');
    await page.locator('#next').click();
    await page.locator('.receipt').waitFor();

    // --- Other years, and only reads ---
    assert.deepEqual(await page.locator('#year option').allInnerTexts(), ['2026', '2025']);
    await page.locator('#year').selectOption('2025');
    assert.equal(await text(page, '#title'), 'Your 2025, unwrapped');
    assert.deepEqual(await page.locator('.present').evaluateAll(all => all.map(b => b.dataset.present)), ['hole'], '5h of tracked time is all 2025 has');
    await page.locator('.present').click();
    await page.locator('#next').click();
    assert.match(await text(page, '.receipt'), /TOTAL\s+1 year/);
    assert.deepEqual(await page.evaluate(() => [...calls].sort()), ['getArchivedTasks', 'getDayContext', 'getTasks']);
    await page.context().close();

    page = await open({ todayStr: '2027-01-02' });
    await loaded(page);
    assert.equal(await page.locator('#year').inputValue(), '2026', 'January shows last year');
    await page.context().close();

    page = await open({ scenario: 'names' });
    await loaded(page);
    assert.match((await reveal(page, 'groundhog')).all, /6 times you finished something called “Write tests”/, 'same name, not necessarily the same task');
    assert.match((await reveal(page, 'peak')).all, /Named1 Named2 \(untitled\)/);
    assert.match((await reveal(page, 'night')).all, /ticking off “\(untitled\)”/);
    assert.equal(await page.locator('.present[data-present="lie"]').count(), 0, '2% over is not a lie');
    // With reduced motion the next button is there at once, and still a double click must not skip a present.
    await page.locator('#toggle-demo').click();
    await page.locator('#lede', { hasText: 'Six presents from someone else’s year.' }).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'title', 'focus survives the reload');
    await page.locator('.present').first().click();
    await page.locator('#next').dblclick();
    assert.equal(await page.locator('.light.on').count(), 2);
    await page.context().close();

    // --- Too little data ---
    page = await open({ scenario: 'none' });
    await loaded(page);
    assert.match(await text(page, '#empty'), /Nothing finished in 2026 yet/);
    assert.equal(await page.locator('#pile-actions').isVisible(), false);
    await page.context().close();
    page = await open({ scenario: 'single' });
    await loaded(page);
    await page.locator('#empty', { hasText: 'Only 1 finished task so far' }).waitFor();
    assert.ok(await page.evaluate(() => document.querySelector('#to-receipt').getBoundingClientRect().top - document.querySelector('#empty p').getBoundingClientRect().bottom) >= 16, 'the text and the button keep their distance');
    await page.locator('#to-receipt').click();
    assert.match((await text(page, '.receipt')).replace(/\s+/g, ' '), /Tasks finished 1 TOTAL SO FAR/);
    await page.context().close();

    // --- Failed and unanswered reads ---
    page = await open({}, {}, p => p.addInitScript(() => { answers.getArchivedTasks = () => { throw Error('Archive is locked'); }; }));
    await page.locator('#error').waitFor();
    assert.match(await text(page, '#error'), /Couldn’t read your tasks\. Archive is locked/);
    await page.locator('#toggle-demo').click();
    await page.locator('.present').first().waitFor();
    assert.match(await text(page, '#footnote'), /made-up year/);
    await page.locator('#toggle-demo').click();
    await page.locator('#error').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'retry');
    assert.equal(await page.locator('.present:visible').count(), 0, 'the made-up year is gone after going back to a failing read');
    await page.evaluate(() => { answers.getArchivedTasks = () => []; });
    await page.locator('#retry').click();
    await page.locator('.present').first().waitFor();
    assert.equal(await page.locator('#error').isVisible(), false);
    await page.context().close();
    page = await open({}, {}, async p => { await p.clock.install(); await p.addInitScript(() => { answers.getTasks = () => new Promise(() => {}); }); });
    await page.clock.fastForward(31000);
    await page.locator('#error').waitFor();
    assert.match(await text(page, '#error'), /did not answer/);
    await page.context().close();

    // --- Motion: something moves by default, nothing with reduced motion ---
    for (const [reducedMotion, expected] of [['no-preference', true], ['reduce', false]]) {
      page = await open({}, { reducedMotion });
      await page.locator('.present').first().click();
      assert.equal(await page.evaluate(() => document.getAnimations().length > 0), expected, reducedMotion);
      await page.context().close();
    }

    // --- A double click opens one present; it must not reach the next button before it is visible ---
    page = await open({}, { reducedMotion: 'no-preference' });
    await loaded(page);
    await page.locator('.present').first().click();
    await page.waitForTimeout(2300);
    const next = await page.locator('#next').boundingBox();
    await page.locator('#back').click();
    await page.locator('.present[data-present="lie"]').click();
    await page.mouse.click(next.x + next.width / 2, next.y + next.height / 2);
    assert.equal(await text(page, '#reveal-title'), 'The Biggest Lie');
    await page.waitForTimeout(2300);
    await page.mouse.click(next.x + next.width / 2, next.y + next.height / 2);
    assert.notEqual(await text(page, '#reveal-title'), 'The Biggest Lie', 'the same spot works once the button shows');
    await page.context().close();

    // --- A quick keyboard user reaches the next button, not the made-up year below it ---
    page = await open({}, { reducedMotion: 'no-preference' });
    await loaded(page);
    await page.locator('.present').first().focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'next');
    await page.context().close();

    // --- Phones: the plugin frame is about 110px shorter than the screen, and the show has to start inside it ---
    for (const viewport of [{ width: 360, height: 630 }, { width: 375, height: 554 }]) {
      page = await open({}, { viewport });
      await loaded(page);
      await page.locator('.present').first().click();
      for (let i = 0; i < 6; i++) {
        const boxes = await page.evaluate(() => ['.toy', '.figure'].map(q => { const r = document.querySelector(q).getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }));
        assert.deepEqual(boxes, [true, true], `${await text(page, '#reveal-title')}: character and number are on screen at ${viewport.width}x${viewport.height}`);
        await page.locator('#next').scrollIntoViewIfNeeded();
        await page.locator('#next').click();
      }
      assert.ok(await page.locator('.printer').evaluate(e => e.getBoundingClientRect().top) >= 0, 'the receipt starts at its top');
      await page.context().close();
    }

    // --- Sound: silent until asked for, one voice at a time, audible and unclipped ---
    page = await open({}, { reducedMotion: 'no-preference' }, p => p.addInitScript(() => {
      window.contexts = 0;
      window.AudioContext = class extends AudioContext { constructor(...args) { super(...args); window.contexts++; } };
    }));
    await loaded(page);
    await page.locator('.present').first().click();
    assert.equal(await page.evaluate(() => contexts), 0, 'no audio before the button is pressed');
    await page.locator('#sound').click();
    await page.waitForFunction(() => playing !== null);
    await page.locator('#back').click();
    assert.equal(await page.evaluate(() => playing), null, 'leaving a present stops its sound');
    await page.locator('.present').first().click();
    assert.equal(await page.evaluate(() => playing !== null && contexts === 1), true);
    await page.locator('#sound').click();
    assert.equal(await page.evaluate(() => playing), null, 'mute is immediate');
    const peaks = await page.evaluate(async () => {
      const render = async (name, ...args) => {
        const ctx = new OfflineAudioContext(1, 44100 * 5, 44100), out = new GainNode(ctx);
        out.connect(ctx.destination);
        SOUNDS[name](out, 0, false, ...args);
        return (await ctx.startRendering()).getChannelData(0).reduce((max, v) => Math.max(max, Math.abs(v)), 0);
      };
      return { first: await render('unwrap', 0, false), last: await render('unwrap', 5, true), print: await render('print') };
    });
    for (const [name, peak] of Object.entries(peaks)) assert.ok(peak > .05 && peak < .9, `${name} peaks at ${peak}`);
    await page.context().close();

    // --- Layout with a hostile title: no sideways scrolling, nothing clipped at the edge ---
    page = await open({}, {}, p => p.addInitScript(() => { const read = answers.getTasks; answers.getTasks = () => read().map(t => ({ ...t, title: 'Donaudampfschifffahrtsgesellschaft'.repeat(6) })); }));
    await loaded(page);
    const widths = [240, 280, 320, 360, 414, 600, 661, 768, 1000, 1440];
    const checkWidths = async view => {
      for (const width of widths) {
        await page.setViewportSize({ width, height: 800 });
        const { scroll, outside } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, outside: [...document.querySelectorAll('.present, .story *, .receipt *, button')].filter(e => { const r = e.getBoundingClientRect(); return r.width && (r.left < -1 || r.right > innerWidth + 1); }).map(e => e.className || e.tagName) }));
        assert.ok(scroll <= width, `${view} scrolls sideways at ${width}px`);
        assert.deepEqual(outside, [], `${view} leaves the screen at ${width}px`);
      }
      await page.setViewportSize({ width: 1000, height: 800 });
    };
    await checkWidths('pile');
    await page.locator('.present').first().click();
    for (let i = 0; i < 6; i++) { await checkWidths(await text(page, '#reveal-title')); await page.locator('#next').click(); }
    await checkWidths('receipt');
    await page.context().close();

    // --- Standalone demo: complete in any month, no requests ---
    for (const [now, year] of [['2026-12-23T12:00:00', '2026'], ['2027-06-10T12:00:00', '2026'], ['2028-12-01T12:00:00', '2028']]) {
      const requests = [];
      page = await open(null, { deviceScaleFactor: 2 }, async p => { p.on('request', r => requests.push(r.url())); await p.clock.setFixedTime(new Date(now)); });
      await loaded(page);
      assert.equal(await text(page, '#title'), `Your ${year}, unwrapped`);
      assert.equal(await page.locator('.present').count(), 6, now);
      assert.equal((await reveal(page, 'goodbye')).title, 'The Long Goodbye');
      assert.match((await reveal(page, 'lie')).all, /37× .*Quick fix: printer driver/);
      assert.match((await reveal(page, 'groundhog')).all, /Water the office plant/);
      assert.match((await reveal(page, 'hole')).all, /61h 20m .*Redesign my personal website/);
      assert.equal(await page.locator('#toggle-demo').isVisible(), false, 'there is no real year to go back to');
      assert.deepEqual(requests, [url]);
      if (now.startsWith('2026')) for (const colorScheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme }); await page.screenshot({ path: path.join(os.tmpdir(), `year-unwrapped-${colorScheme}.png`) }); }
      await page.context().close();
    }
    assert.deepEqual(errors, []);
    console.log(`PASS: facts, receipt, years, too little data, failed reads, motion, double click, keyboard, phones, sound (peaks ${Object.values(peaks).map(p => p.toFixed(2)).join('/')}), layout at ${widths.length} widths, standalone demo. Screenshots in ${os.tmpdir()}`);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
