// Real app with a real, imported archive. Usage: node tests/live.cjs /path/to/super-productivity
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { pathToFileURL } = require('node:url');
const { packPlugin } = require('../../../tools/pack.cjs');

(async () => {
  if (!process.argv[2]) throw Error('Pass the path to a built Super Productivity checkout.');
  const appDir = path.resolve(process.argv[2]);
  let buildDir;
  for (const candidate of ['.tmp/angular-dist/browser', 'dist/browser']) {
    const dir = path.join(appDir, candidate);
    if (await fs.stat(path.join(dir, 'index.html')).catch(() => null)) { buildDir = await fs.realpath(dir); break; }
  }
  if (!buildDir) throw Error('No built frontend found in ' + appDir);
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'year-unwrapped-live-'));
  const mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.png': 'image/png' };
  const server = http.createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      const file = await fs.realpath(path.join(buildDir, pathname === '/' ? 'index.html' : pathname));
      if (!file.startsWith(buildDir + path.sep)) { res.writeHead(403).end(); return; }
      res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
      res.end(await fs.readFile(file));
    } catch { res.writeHead(404).end(); }
  });
  let browser;
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const base = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'en-US', serviceWorkers: 'block', colorScheme: 'light', reducedMotion: 'reduce', acceptDownloads: true });
    context.setDefaultTimeout(30000);
    await context.addInitScript(() => {
      try {
        for (const key of ['SUP_ONBOARDING_PRESET_DONE', 'SUP_ONBOARDING_HINTS_DONE', 'SUP_IS_SHOW_TOUR', 'SUP_EXAMPLE_TASKS_CREATED']) localStorage.setItem(key, 'true');
      } catch { /* An iframe can temporarily have an opaque origin. */ }
    });
    const page = await context.newPage();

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
    const backupFile = path.join(temp, 'backup.json');
    await (await download).saveAs(backupFile);
    const backup = JSON.parse(await fs.readFile(backupFile, 'utf8'));
    const data = backup.data || backup;
    const toAppTask = ({ doneOn, repeatCfgId, ...t }) => ({ ...t, ...(doneOn && { doneOn }), ...(repeatCfgId && { repeatCfgId }), tagIds: [], attachments: [], projectId: 'INBOX_PROJECT' });
    const put = (state, tasks) => { for (const t of tasks) { state.ids.push(t.id); state.entities[t.id] = t; } };
    const done = madeUp.tasks.filter(t => t.isDone).map(toAppTask), open = madeUp.tasks.filter(t => !t.isDone).map(toAppTask);
    // Super Productivity keeps recent and older archived tasks in two stores; the plugin has to see both.
    put(data.archiveOld.task, done.slice(0, 400));
    put(data.archiveYoung.task, done.slice(400));
    put(data.task, open);
    data.project.entities.INBOX_PROJECT.taskIds.push(...open.map(t => t.id));
    await fs.writeFile(backupFile, JSON.stringify(backup));
    await page.locator('file-imex input[type="file"]').setInputFiles(backupFile);
    await page.waitForURL(/#\/(tag|project|active)/);
    await page.locator('task', { hasText: 'Redesign my personal website' }).first().waitFor({ state: 'attached' }).catch(() => {});

    const archive = path.join(temp, 'year-unwrapped.zip');
    packPlugin(path.resolve(__dirname, '..'), archive);
    await page.goto(`${base}/#/config`);
    await page.locator('mat-tab-header .mat-mdc-tab:has(mat-icon:has-text("extension"))').click();
    await page.locator('plugin-management [role=tab]', { hasText: 'Community' }).click();
    await page.locator('plugin-management input[type=file]').setInputFiles(archive);
    await page.locator('dialog-confirm [e2e="confirmBtn"]').click();
    const card = page.locator('plugin-management [data-plugin-id="ridonculous-year-unwrapped"]');
    await card.waitFor();
    if (await card.getByRole('switch').getAttribute('aria-checked') !== 'true') await card.getByRole('switch').click();
    const openPlugin = async () => {
      await page.goto(`${base}/#/plugins/ridonculous-year-unwrapped/index`);
      const iframe = page.locator('plugin-index iframe');
      await iframe.waitFor();
      const frame = await (await iframe.elementHandle()).contentFrame();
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
    await page.goto(`${base}/#/tag/TODAY/tasks`);
    const input = page.locator('add-task-bar.global .main-input');
    if (!await input.isVisible()) await page.locator('.tour-addBtn').click();
    await input.fill('Water the real plant');
    await page.locator('.e2e-add-task-submit').click();
    const task = page.locator('task', { hasText: 'Water the real plant' });
    await task.waitFor();
    await page.keyboard.press('Escape');
    await task.hover();
    await task.locator('done-toggle').click();
    await page.waitForTimeout(1000); // the app animates the tick before saving it
    frame = await openPlugin();
    assert.equal(await count(), countBefore + 1);
    console.log(`PASS: real app, ${done.length} archived tasks imported, six presents and receipt match, light/dark, read-only, made-up year, newly finished task counted. Screenshots in ${os.tmpdir()}`);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(temp, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
