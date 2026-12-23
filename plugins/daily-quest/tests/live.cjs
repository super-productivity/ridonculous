// Plays a whole day on the map in the real app. Usage: node tests/live.cjs /path/to/super-productivity
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const { startApp } = require('../../../tools/host.cjs');

(async () => {
  if (!process.argv[2]) throw Error('Pass the path to a built Super Productivity checkout.');
  const app = await startApp(process.argv[2]), { page } = app;
  const shot = name => page.screenshot({ path: path.join(os.tmpdir(), `daily-quest-live-${name}.png`) });
  try {
    const { id } = await app.install(path.resolve(__dirname, '..'));
    let map = await app.openView(id);
    const now = Date.now();
    const ids = await map.evaluate(async now => {
      const add = task => PluginAPI.addTask({ isIgnoreShortSyntax: true, ...task });
      const boss = await add({ title: 'Launch the newsletter' });
      const steps = []; for (const title of ['Draft the first issue', 'Pick a subject line', 'Hit send']) steps.push(await add({ title, parentId: boss }));
      const call = await add({ title: 'Call the plumber' });
      await PluginAPI.updateTask(call, { dueWithTime: now });
      return { boss, steps, call };
    }, now);
    const done = async taskId => (await map.evaluate(() => PluginAPI.getTasks())).find(task => task.id === taskId).isDone;
    const press = label => map.locator('#act', { hasText: label }).click();
    const button = label => map.locator('#act', { hasText: label }).waitFor();
    const message = text => map.locator('#status.shown', { hasText: text }).waitFor();
    const show = async role => { if (await map.locator('#panel').isVisible()) await map.locator('#close-detail').click(); await map.locator('#node-' + role).click(); };
    const running = page.locator('main-header .current-task-title');

    // The UI kit must not reveal the closed picker (it did with 20.4.0 and Daily Quest 0.3).
    assert.equal(await map.locator('#sp-ui-kit').count(), 1);
    assert.equal(await map.locator('#picker').isVisible(), false);

    await show('boss');
    await map.locator('#choice').click();
    assert.match(await map.getByRole('option', { name: /Call the plumber/ }).textContent(), /Today/);
    await map.getByRole('option', { name: /^Launch the newsletter/ }).click();
    await press('Take the next step');
    await button('Clear this step');
    await running.getByText('Draft the first issue').waitFor();

    // Leave the map and come back: it still knows what is running.
    await page.goto(`${app.base}/#/tag/TODAY/tasks`);
    await page.locator('task-list').first().waitFor();
    map = await app.openView(id);
    await map.locator('#node-boss[data-status=active]').waitFor();
    await show('boss');
    await press('Clear this step');
    await message('Step cleared. 2 to go.');
    assert.equal(await done(ids.steps[0]), true);

    // A break stops the app's timer.
    await press('Take the next step');
    await running.getByText('Pick a subject line').waitFor();
    await show('recovery');
    await map.locator('#choice').click();
    await map.getByRole('button', { name: 'Walk outside' }).click();
    await press('Take a breather');
    await message('Timer stopped.');
    await running.waitFor({ state: 'detached' });

    // A side quest, from the stash to done.
    await show('side');
    await map.locator('#choice').click();
    await map.getByRole('option', { name: /Call the plumber/ }).click();
    await map.getByRole('button', { name: 'Start: Call the plumber' }).click();
    await map.getByRole('button', { name: 'Finish: Call the plumber' }).click();
    await message('Side quest done.');
    assert.equal(await done(ids.call), true);

    // Steps finished in the app's own task list show up by themselves, then the boss falls.
    await show('boss');
    await map.evaluate(async steps => { for (const step of steps) await PluginAPI.updateTask(step, { isDone: true }); }, ids.steps.slice(1));
    await press('Defeat the boss');
    await message('Victory!');
    assert.equal(await done(ids.boss), true);
    assert.equal(await map.locator('.waypoint[data-status=complete]').count(), 3);
    await map.locator('#close-detail').click();

    // Both themes, and the phone layout.
    for (const mode of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: mode });
      await map.waitForFunction(mode => getComputedStyle(document.documentElement).getPropertyValue('--is-dark-theme').trim() === (mode === 'dark' ? '1' : '0'), mode);
      await page.waitForTimeout(1500); // the adventurer walks
      await shot(mode);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await map.locator('.map').evaluate(element => element.clientHeight > element.clientWidth), true);
    await page.waitForTimeout(1500);
    await shot('phone');

    // The day is still there after a reload, and the timer stays stopped.
    await page.reload();
    map = await app.openView(id);
    for (const role of ['boss', 'recovery', 'side']) await map.locator(`#node-${role}[data-status=complete]`).waitFor();
    assert.deepEqual(app.errors, []);
    console.log(`PASS: real app install, task picker, steps with the app's timer, coming back to a running task, a break that stops it, side quest, victory, light/dark/phone, and a reload. Screenshots: ${path.join(os.tmpdir(), 'daily-quest-live-*.png')}`);
  } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
