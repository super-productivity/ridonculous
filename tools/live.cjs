#!/usr/bin/env node
// Real host, normal ZIP installation, and a browser profile reserved for experiments.
const fs = require('node:fs/promises');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { startApp } = require('./host.cjs');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const smoke = args.includes('--smoke');
const positional = args.filter(arg => arg !== '--smoke');
if (positional.length > 2 || args.includes('--help')) {
  console.log('Usage: npm run dev -- [plugin-folder=daily-quest] [Super-Productivity-checkout]\nSet SP_DIR instead of the second argument if preferred.\nUse npm run test:live -- [plugin-folder] [checkout] for a headless smoke test.');
  process.exit(args.includes('--help') ? 0 : 1);
}
const pluginName = positional[0] || 'daily-quest';
if (!/^[a-z0-9][a-z0-9-]*$/.test(pluginName)) throw Error('Plugin folder must be a lowercase name under plugins/.');
const pluginDir = path.join(root, 'plugins', pluginName);
const appDir = path.resolve(positional[1] || process.env.SP_DIR || path.join(root, '../super-productivity'));
const localDir = path.join(root, '.local');
let app, terminal;

async function install() {
  const manifest = await app.install(pluginDir);
  if (!manifest.iFrame) {
    // Background plugins have no view to open; their plugin.js runs once enabled.
    console.log(`Installed ${manifest.name}; background plugin enabled (no view).`);
    return manifest;
  }
  const frame = await app.openView(manifest.id);
  const tasks = await frame.evaluate(() => window.PluginAPI.getTasks());
  if (!Array.isArray(tasks)) throw Error('The live task API did not return tasks.');
  console.log(`Installed ${manifest.name}; real PluginAPI connected (${tasks.length} tasks).`);
  return manifest;
}

// Same demo tasks for every video. Only an empty Today list is seeded, so manual test data is never touched.
async function seedDemoTasks() {
  await app.page.goto(`${app.base}/#/tag/TODAY/tasks`);
  // The header renders its page title only after the initial data load, so the count below sees real data.
  await app.page.locator('main-header page-title').waitFor();
  await app.page.locator('task-list').first().waitFor();
  if (await app.page.locator('task').count()) return;
  const titles = JSON.parse(await fs.readFile(path.join(__dirname, 'demo-tasks.json'), 'utf8'));
  await app.addTasks(titles);
  console.log(`Seeded ${titles.length} demo tasks into the empty Today list.`);
}

async function main() {
  await fs.access(path.join(pluginDir, 'manifest.json'));
  const profile = path.join(localDir, 'browser-profile');
  await fs.mkdir(localDir, { recursive: true });
  app = await startApp(appDir, {
    timeout: 30000,
    // The smoke test uses a temporary profile and any free port. A fixed viewport would only crop the page when the headed window is resized.
    ...(smoke ? {} : { port: 4173, profile, headless: false, viewport: null, args: ['--window-size=1440,1000'] }),
  });
  console.log(`Serving ${app.buildDir}\nProfile: ${smoke ? 'temporary' : profile}\nApp: ${app.base}`);
  await seedDemoTasks();
  const manifest = await install();
  if (smoke) {
    await install();
    await app.page.waitForTimeout(800);
    await app.page.screenshot({ path: path.join(localDir, 'live-smoke.png') });
    console.log(`PASS: real app startup, ZIP installation, ${manifest.iFrame ? 'plugin bridge, ' : ''}and reinstallation.`);
    return;
  }
  console.log('Edit the plugin, then press Enter here to repack and reinstall. Ctrl+C or close the browser to stop.\nThis profile is for test data. Leave sync disconnected.');
  terminal = createInterface({ input: process.stdin, output: process.stdout });
  let installing = false;
  terminal.on('line', async () => {
    if (installing) return;
    installing = true;
    try { await install(); }
    catch (error) { console.error(`Reload failed: ${error.message}`); }
    finally { installing = false; }
  });
  await new Promise(resolve => app.context.once('close', resolve));
}
async function cleanup() {
  terminal?.close();
  await app?.close();
}
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => {
  if (stopping) return;
  stopping = true; await cleanup(); process.exit(0);
});
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(cleanup);
