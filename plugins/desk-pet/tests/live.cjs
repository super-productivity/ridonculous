// Installs Desk Pet into a built Super Productivity web app and feeds Mochi with a real task completion.
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const { startApp } = require('../../../tools/host.cjs');

(async () => {
  if (!process.argv[2]) throw Error('Pass the path to a built Super Productivity checkout.');
  const app = await startApp(process.argv[2], { colorScheme: 'light', reducedMotion: 'reduce', viewport: { width: 1440, height: 1100 } }), { page, base } = app;
  try {
    const row = app.pluginRow(await app.install(path.resolve(__dirname, '..')));
    // Mochi lives in the host page itself, on every route.
    const mochi = page.locator('ridonculous-desk-pet');
    const mood = mochi.locator('#mood');
    await page.goto(`${base}/#/tag/TODAY/tasks`);
    await mood.filter({ hasText: 'Mochi is hungry' }).waitFor();
    assert.match(await mochi.locator('#stats').textContent(), /Never fed yet/);
    const paw = page.locator('plugin-header-btns button', { hasText: 'pets' });
    assert.equal(await paw.count(), 1, 'one button, although the app may load a plugin twice right after its start');

    // Feed Mochi through the normal app UI; the plugin itself never writes.
    await app.addTasks(['Water the plants', 'Reply to Sam']);
    const task = page.locator('task', { hasText: 'Water the plants' });
    await task.hover();
    await task.locator('done-toggle').click();
    await mood.filter({ hasText: 'Nom nom!' }).waitFor();
    assert.match(await mochi.locator('#pet').getAttribute('class'), /content munch/);
    assert.match(await mochi.locator('#stats').innerText(), /1 of 3 snacks today · 0 overdue\nLast snack today/);
    await page.screenshot({ path: path.join(os.tmpdir(), 'desk-pet-live-fed.png') });

    // Still there on another page. The plugin's own settings button opens Mochi's rules; one snack is now enough.
    await app.openPluginSettings();
    await mood.filter({ hasText: 'Mochi is content' }).waitFor();
    await row.locator('button:has(mat-icon:text("settings"))').click();
    const dialog = page.locator('mat-dialog-container');
    await dialog.getByLabel('Snacks per day').fill('1');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await mood.filter({ hasText: 'Mochi is overjoyed' }).waitFor();
    // Right-clicking Mochi shows the same, saved settings.
    await mochi.locator('#pet').click({ button: 'right' });
    assert.equal(await dialog.getByLabel('Snacks per day').inputValue(), '1');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await dialog.waitFor({ state: 'detached' });

    // Both themes.
    for (const mode of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: mode });
      await mochi.locator('#pet').click();
      await page.screenshot({ path: path.join(os.tmpdir(), `desk-pet-live-${mode}.png`) });
    }

    // Mochi can be dragged across the real app and stays put after a reload.
    const box = await mochi.locator('#pet').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down(); await page.mouse.move(420, 320, { steps: 8 }); await page.mouse.up();
    const centreOf = b => [Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 2)];
    assert.deepEqual(centreOf(await mochi.locator('#pet').boundingBox()), [420, 320]);
    await page.reload();
    await mood.filter({ hasText: 'Mochi is' }).waitFor();
    assert.deepEqual(centreOf(await mochi.locator('#pet').boundingBox()), [420, 320]);
    await page.screenshot({ path: path.join(os.tmpdir(), 'desk-pet-live-dragged.png') });

    // The header button (the host renders it without a label) hides Mochi; disabling the plugin removes them.
    await paw.click();
    assert.equal(await mochi.isVisible(), false);
    await paw.click();
    await mochi.waitFor();
    await app.openPluginSettings();
    await row.getByRole('switch').click();
    await mochi.waitFor({ state: 'detached' });
    console.log(`PASS: real app install, overlay on every page, hungry start, feeding from a real completion, settings dialog, light/dark, dragging remembered across reload, hide button, removal on disable. Screenshots in ${os.tmpdir()}`);
  } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
