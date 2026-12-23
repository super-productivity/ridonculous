// Tries three cases in the real app. Usage: node tests/live.cjs /path/to/super-productivity
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const { startApp } = require('../../../tools/host.cjs');

(async () => {
  if (!process.argv[2]) throw Error('Pass the path to a built Super Productivity checkout.');
  const app = await startApp(process.argv[2]), { page } = app;
  const shot = name => page.screenshot({ path: path.join(os.tmpdir(), `procrastination-court-live-${name}.png`) });
  try {
    const { id } = await app.install(path.resolve(__dirname, '..'));
    let court = await app.openView(id);
    const ids = await court.evaluate(async () => {
      const add = task => PluginAPI.addTask({ isIgnoreShortSyntax: true, ...task }), { todayStr } = await PluginAPI.getDayContext();
      const tax = await add({ title: 'Finally sort out my tax return', notes: 'Keep my original notes', timeEstimate: 7200000 });
      await PluginAPI.updateTask(tax, { dueDay: '2024-01-31', timeSpentOnDay: { [todayStr]: 2700000 }, timeSpent: 2700000 });
      const letter = await add({ title: 'Launch the newsletter' });
      const steps = []; for (const title of ['Draft the first issue', 'Hit send']) steps.push(await add({ title, parentId: letter }));
      return { tax, letter, steps, call: await add({ title: 'Make that dentist appointment', timeEstimate: 600000 }) };
    });
    const task = async taskId => (await court.evaluate(() => PluginAPI.getTasks())).find(item => item.id === taskId);
    const text = (selector, hasText) => court.locator(selector, { hasText }).waitFor();
    const running = page.locator('main-header .current-task-title');
    const plead = async (taskId, defense) => {
      await court.locator(await court.locator('#outcome').isVisible() ? '#another' : await court.locator('#hearing').isVisible() ? '#change-case' : '#call-case').click();
      await court.locator(`[data-task-id="${taskId}"]`).click();
      await court.locator(`[data-plea="${defense}"]`).click();
      await court.locator('#hear-verdict').click();
    };
    const leave = async () => { await page.goto(`${app.base}/#/tag/TODAY/tasks`); await page.locator('plugin-index').waitFor({ state: 'detached' }); };

    // The case: new tasks arrive by themselves, the longest avoided one first, with the numbers the app knows.
    await court.locator(`[data-task-id="${ids.call}"]`).waitFor({ state: 'attached' });
    assert.equal(await court.locator('.case-item').first().getAttribute('data-task-id'), ids.tax);
    await court.locator('#sound').click();
    assert.equal(await court.evaluate(() => audioContext.state), 'running');
    await plead(ids.tax, 'big');
    assert.match(await court.locator('#evidence').textContent(), /^Missed its court date \d years? ago · 2h estimated · 45m served$/);
    await court.waitForFunction(() => document.querySelector('#judge').dataset.chat === 'speaking');
    await court.locator('#sound').click();

    // One small step, with its literal title. What the court says about times is what the app does.
    await court.locator('[data-verdict="shrink"]').click();
    await text('#shrink-effect', 'its 2h estimate is replaced by these 5 minutes, and the 45m tracked so far move to this step, with the 5 minutes on top');
    const literal = 'Open the folder #tax @tomorrow 2h';
    await court.locator('#small-step').fill(literal);
    // The host's theme changes while a draft and the picker are open.
    await court.locator('#change-case').click();
    assert.equal(await court.locator('#sp-ui-kit').count(), 1);
    for (const mode of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: mode });
      await court.waitForFunction(mode => getComputedStyle(document.documentElement).getPropertyValue('--is-dark-theme').trim() === (mode === 'dark' ? '1' : '0'), mode);
      const colors = await court.evaluate(() => {
        const resolve = name => { const probe = document.createElement('span'); probe.style.color = `var(${name})`; document.body.append(probe); const { color } = getComputedStyle(probe); probe.remove(); return color; };
        const background = selector => getComputedStyle(document.querySelector(selector)).backgroundColor;
        return { page: [background('body'), resolve('--bg')], text: [getComputedStyle(document.body).color, resolve('--text-color')], picker: [background('#picker'), resolve('--card-bg')], primary: [background('#call-case'), resolve('--c-primary')] };
      });
      for (const [part, [actual, expected]] of Object.entries(colors)) assert.equal(actual, expected, `${mode}: ${part} follows the host's theme`);
      await shot(`${mode}-picker`);
    }
    await court.locator('#close-picker').click();
    assert.equal(await court.locator('#small-step').inputValue(), literal, 'Theme changes preserve the draft');
    await court.locator('#shrink-form button[type="submit"]').click();
    await text('#stamp', 'Sentence reduced');
    const parent = await task(ids.tax), step = await task(parent.subTaskIds[0]);
    assert.deepEqual([parent.title, parent.notes, parent.isDone, parent.timeEstimate], ['Finally sort out my tax return', 'Keep my original notes', false, 300000]);
    assert.deepEqual([step.title, step.parentId, step.timeEstimate, step.timeSpent], [literal, ids.tax, 3000000, 2700000]);
    await court.locator('#start-step').click();
    await running.getByText(literal).waitFor(); await page.waitForTimeout(1500);
    assert.equal(await page.getByText('Time estimate exceeded').count(), 0);

    // Leave the court and come back: it is still rooting for that step. Finished in the app, it counts here, too.
    await leave(); court = await app.openView(id);
    await court.locator('#hearing.cozy').waitFor(); await text('#step-title', literal);
    await shot('resumed');
    await court.evaluate(step => PluginAPI.updateTask(step, { isDone: true }), step.id);
    await text('#stamp', 'Step served');
    await court.locator('#go-on').click(); await text('#start-title', 'Close the case');
    await court.locator('[data-verdict="start"]').click(); await text('#outcome-title', 'It’s done. Actually done.');
    assert.equal((await task(ids.tax)).isDone, true);
    await page.emulateMedia({ colorScheme: 'light' }); await shot('closed');

    // A parent starts its next step; "I did it!" finishes just that step and stops its timer.
    await plead(ids.letter, 'boring'); await court.locator('[data-verdict="start"]').click();
    await running.getByText('Draft the first issue').waitFor();
    await court.locator('#finish').click(); await text('#outcome-title', 'One step down.');
    assert.deepEqual([(await task(ids.steps[0])).isDone, (await task(ids.steps[1])).isDone, (await task(ids.letter)).isDone], [true, false, false]);

    // Dismissing leaves the task alone and survives a reload.
    await plead(ids.call, 'irrelevant'); await court.locator('[data-verdict="dismiss"]').click(); await text('#stamp', 'Case dismissed');
    const { isDone, title, timeEstimate } = await task(ids.call); assert.deepEqual([isDone, title, timeEstimate], [false, 'Make that dentist appointment', 600000]);
    await page.waitForTimeout(1200); // the app stores a second save within a second a little later
    await page.setViewportSize({ width: 390, height: 844 }); await page.reload(); court = await app.openView(id);
    await text('#cat-caption', 'Welcome back'); await shot('phone');
    assert.equal(await court.locator(`[data-task-id="${ids.call}"]`).count(), 0);
    await court.locator('#call-case').click(); await court.locator('#dismissed-filter').click(); await court.locator(`[data-task-id="${ids.call}"]`).click();
    await text('#case-title', 'Make that dentist appointment');
    assert.deepEqual(JSON.parse(await court.evaluate(() => PluginAPI.loadSyncedData())), { version: 1, dismissed: [] });
    assert.deepEqual(app.errors, []);
    console.log(`PASS: real app install, docket order and dates, a small step and what it does to the times, the app's timer, coming back to a started case, finishing steps and the whole task, dismissal across a reload, and light/dark/phone. Screenshots: ${path.join(os.tmpdir(), 'procrastination-court-live-*.png')}`);
  } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
