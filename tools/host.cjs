// Runs a built Super Productivity web app in an isolated browser and installs plugins into it the way a person would.
// Shared by the launcher (live.cjs) and the plugins' live tests. Works with the plugin settings of 20.4.0 and the ones before.
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { chromium } = require('playwright');
const { packPlugin } = require('./pack.cjs');

const mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

async function findBuild(appDir) {
  for (const candidate of ['.tmp/angular-dist/browser', 'dist/browser']) {
    const dir = path.resolve(appDir, candidate);
    if (await fs.stat(path.join(dir, 'index.html')).catch(() => null)) return fs.realpath(dir);
  }
  throw Error(`No web build found in ${appDir}. In that checkout, run npm ci and npm run buildFrontend:e2e first. See README.md.`);
}

async function serve(buildDir, port) {
  const server = http.createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      const file = await fs.realpath(path.join(buildDir, pathname === '/' ? 'index.html' : pathname));
      if (!file.startsWith(buildDir + path.sep)) { res.writeHead(403).end(); return; }
      const data = await fs.readFile(file);
      res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    } catch { res.writeHead(404).end('Not found'); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  return server;
}

/**
 * Starts the app from a built checkout. Without `profile` the browser profile is temporary; other options go to the
 * browser context. Returns the page, helpers to install and open plugins, the page errors seen so far, and close().
 */
async function startApp(appDir, { port = 0, profile = '', timeout = 10000, ...options } = {}) {
  const buildDir = await findBuild(appDir), server = await serve(buildDir, port);
  const stopServer = () => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); };
  const context = await chromium.launchPersistentContext(profile, {
    headless: true, locale: 'en-US', serviceWorkers: 'block', viewport: { width: 1440, height: 1000 }, ...options,
    // Linux Chromium only offers speech voices (speech-dispatcher) behind this flag.
    args: ['--enable-speech-dispatcher', ...(options.args || [])],
  }).catch(async error => { await stopServer(); throw error; });
  context.setDefaultTimeout(timeout);
  await context.addInitScript(() => {
    try {
      for (const key of ['SUP_ONBOARDING_PRESET_DONE', 'SUP_ONBOARDING_HINTS_DONE', 'SUP_IS_SHOW_TOUR', 'SUP_EXAMPLE_TASKS_CREATED']) localStorage.setItem(key, 'true');
    } catch { /* Plugin teardown can briefly create an opaque frame. */ }
  });
  const base = `http://127.0.0.1:${server.address().port}`, page = context.pages()[0] || await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));

  const upload = page.locator('plugin-management input[type=file][accept=".zip"]');
  /** Opens Settings → Plugins → Community, where installed plugins have their row. Before 20.4.0 there was just one page. */
  async function openPluginSettings() {
    await page.goto(`${base}/#/config`);
    await page.locator('mat-tab-header .mat-mdc-tab:has(mat-icon:has-text("extension"))').click();
    const community = page.locator('plugin-management').getByRole('tab', { name: 'Community' });
    await community.or(upload).first().waitFor({ state: 'attached' });
    if (await community.count()) await community.click();
  }
  /** A plugin's row in the settings, with its switch and gear. Before 20.4.0 it was a card that only showed the name. */
  const pluginRow = ({ id, name }) => page.locator(`plugin-management .plugin-row[data-plugin-id="${id}"]`)
    .or(page.locator('plugin-management mat-card').filter({ has: page.locator('mat-card-title', { hasText: name }) }));

  /** Packs a plugin folder, installs the ZIP (again), switches the plugin on, and returns its manifest. */
  async function install(pluginDir) {
    const manifest = JSON.parse(await fs.readFile(path.join(pluginDir, 'manifest.json'), 'utf8'));
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ridonculous-')), archive = path.join(temp, `${manifest.id}.zip`);
    try {
      packPlugin(pluginDir, archive);
      await closeDialogs(); // one the plugin left open (e.g. a welcome prompt) would block the clicks below
      await openPluginSettings();
      await upload.setInputFiles(archive);
      // Consent is only automated for the explicitly selected local plugin in this isolated profile.
      await page.locator('dialog-confirm [e2e="confirmBtn"]').click();
      await page.waitForFunction(input => input.value === '', await upload.elementHandle()); // the app clears it once installed
      const row = pluginRow(manifest), toggle = row.getByRole('switch');
      if (await toggle.getAttribute('aria-checked') !== 'true') await toggle.click();
      await row.locator('[role=switch][aria-checked=true]').waitFor();
    } finally { await fs.rm(temp, { recursive: true, force: true }); }
    return manifest;
  }
  async function closeDialogs() {
    for (let i = 0; i < 5 && await page.locator('mat-dialog-container').count(); i++) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
    }
  }

  /** Opens a plugin's own view and returns its frame, connected to the app. */
  async function openView(id) {
    await page.goto(`${base}/#/plugins/${encodeURIComponent(id)}/index`);
    // While pages change, the previous plugin view can still be fading out.
    await page.waitForFunction(() => document.querySelectorAll('plugin-index iframe').length === 1 && !document.querySelector('plugin-index iframe.hidden'));
    const frame = await (await page.locator('plugin-index iframe').elementHandle()).contentFrame();
    await frame.waitForFunction(() => Boolean(window.PluginAPI));
    return frame;
  }

  /** Adds tasks to Today through the app's own input. Titles use short syntax: "1h" is an estimate, "20m/1h" is time spent / estimate. */
  async function addTasks(titles) {
    await page.goto(`${base}/#/tag/TODAY/tasks`);
    const input = page.locator('add-task-bar.global .main-input');
    await page.locator('task-list').first().waitFor();
    if (!await input.isVisible()) await page.locator('.tour-addBtn').click();
    const before = await page.locator('task').count();
    for (const [i, title] of titles.entries()) {
      await input.fill(title);
      await page.locator('.e2e-add-task-submit').click();
      await page.locator('task').nth(before + i).waitFor();
    }
    await page.keyboard.press('Escape');
    // The app then moves the keyboard to the task added last. Without waiting, the next key could still go there.
    await page.waitForFunction(() => document.activeElement?.localName === 'task', null, { timeout: 3000 }).catch(() => {});
  }

  const close = async () => { await context.close().catch(() => {}); await stopServer(); };
  return { page, context, base, buildDir, errors, openPluginSettings, pluginRow, install, closeDialogs, openView, addTasks, close };
}

module.exports = { startApp };
