// Real app with a real, imported archive. Usage: node tests/live.cjs /path/to/super-productivity
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { startApp } = require('../../../tools/host.cjs');

(async () => {
  if (!process.argv[2]) throw Error('Pass the path to a built Super Productivity checkout.');
  const app = await startApp(process.argv[2], { colorScheme: 'light', reducedMotion: 'reduce', viewport: { width: 1280, height: 860 }, timeout: 30000 }), { page, base } = app;
  try {
    // The plugin's own made-up year becomes the archive, so the real app has to agree with the demo.
    await page.goto(pathToFileURL(path.resolve(__dirname, '../index.html')).href);
    const madeUp = await page.evaluate(() => madeUpYear());
    const expected = await page.evaluate(() => { const s = madeUpYear(); return unwrapYear(s, s.todayStr.slice(0, 4)); });
    const year = madeUp.todayStr.slice(0, 4);

    // Export this app's own backup, fill its archive, and import it the way a person would.
    await page.goto(`${base}/#/config`);
    await page.locator('mat-tab-header .mat-mdc-tab:has(mat-icon:has-text("cloud_sync"))').click();
    await page.locator('collapsible:has-text("Import/Export")').locator('.collapsible-header, .header').first().click();
    const download = page.waitForEvent('download');
    await page.locator('file-imex button:has(mat-icon:has-text("file_upload"))').first().click();
    const backup = JSON.parse(await fs.readFile(await (await download).path(), 'utf8'));
    const data = backup.data || backup;
    const toAppTask = ({ doneOn, repeatCfgId, ...t }) => ({ ...t, ...(doneOn && { doneOn }), ...(repeatCfgId && { repeatCfgId }), tagIds: [], attachments: [], projectId: 'INBOX_PROJECT' });
    const put = (state, tasks) => { for (const t of tasks) { state.ids.push(t.id); state.entities[t.id] = t; } };
    const done = madeUp.tasks.filter(t => t.isDone).map(toAppTask), open = madeUp.tasks.filter(t => !t.isDone).map(toAppTask);
    // Super Productivity keeps recent and older archived tasks in two stores; the plugin has to see both.
    put(data.archiveOld.task, done.slice(0, 400));
    put(data.archiveYoung.task, done.slice(400));
    put(data.task, open);
    data.project.entities.INBOX_PROJECT.taskIds.push(...open.map(t => t.id));
    await page.locator('file-imex input[type="file"]').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
    await page.waitForURL(/#\/(tag|project|active)/);
    await page.locator('task', { hasText: 'Redesign my personal website' }).first().waitFor({ state: 'attached' }).catch(() => {});

    const { id } = await app.install(path.resolve(__dirname, '..'));
    const openPlugin = async () => {
      const frame = await app.openView(id);
      await frame.locator('#stage:not([aria-busy])').waitFor();
      if (await frame.locator('#year').isVisible()) await frame.locator('#year').selectOption(year);
      return frame;
    };
    let frame = await openPlugin();
    const snapshot = () => frame.evaluate(async () => JSON.stringify([await PluginAPI.getTasks(), await PluginAPI.getArchivedTasks()]));
    const before = await snapshot();
    assert.equal(await frame.locator('html.standalone').count(), 0, 'the real UI kit is used, not the preview styles');
    assert.equal(await frame.locator('.present').count(), 6);
    await page.screenshot({ path: path.join(os.tmpdir(), 'year-unwrapped-live-pile.png') });
    for (const present of expected.presents) {
      await frame.locator(`.present[data-present="${present.key}"]`).click();
      assert.equal(await frame.locator('.figure').innerText(), present.figure, present.key);
      if (present.task) assert.equal(await frame.locator('.task-title').innerText(), `“${present.task}”`);
      await page.screenshot({ path: path.join(os.tmpdir(), `year-unwrapped-live-${present.key}.png`) });
      await frame.locator('#back').click();
    }
    await frame.locator('#to-receipt').click();
    const finished = () => frame.locator('.receipt dd').first().innerText();
    assert.equal(await finished(), String(expected.done));
    for (const mode of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: mode });
      await frame.waitForFunction(m => getComputedStyle(document.documentElement).getPropertyValue('--is-dark-theme').trim() === (m === 'dark' ? '1' : '0'), mode);
      await page.screenshot({ path: path.join(os.tmpdir(), `year-unwrapped-live-receipt-${mode}.png`) });
    }
    assert.equal(await snapshot(), before, 'unwrapping changes no task');

    // The made-up year is reachable inside the app too, and leads back to the real one.
    await frame.locator('#toggle-demo').click();
    await frame.locator('#footnote', { hasText: 'made-up year' }).waitFor();
    await frame.locator('#toggle-demo').click();
    await frame.locator('#footnote', { hasText: 'Changes nothing' }).waitFor();

    // A task ticked off in the normal list shows up the next time the plugin is opened.
    const thisYear = String(new Date().getFullYear());
    const count = async () => frame.evaluate(y => unwrapYear(source, y).done, thisYear);
    const countBefore = await count();
    await app.addTasks(['Water the real plant']);
    const task = page.locator('task', { hasText: 'Water the real plant' });
    await task.hover();
    await task.locator('done-toggle').click();
    await page.waitForTimeout(1000); // the app animates the tick before saving it
    frame = await openPlugin();
    assert.equal(await count(), countBefore + 1);
    console.log(`PASS: real app, ${done.length} archived tasks imported, six presents and receipt match, light/dark, read-only, made-up year, newly finished task counted. Screenshots in ${os.tmpdir()}`);
  } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
