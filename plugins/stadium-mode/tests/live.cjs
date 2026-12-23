// Plays a match in a built Super Productivity web app: every reaction comes from the app's own controls, and the sound
// from the browser's real audio engine. Only the speech engine is a stand-in, because few test machines have a voice.
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const { startApp } = require('../../../tools/host.cjs');

/** Runs in the page before the app: writes down what is said and measures what reaches the speakers. */
const listen = () => {
  window.said = [];
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  Object.defineProperty(window, 'speechSynthesis', { value: {
    cancel() {}, getVoices: () => [{ name: 'Test', lang: 'en-US', localService: true }],
    speak(utterance) { window.said.push(utterance.text); setTimeout(() => utterance.onend?.(), 1000); },
  } });
  const { connect } = AudioNode.prototype;
  AudioNode.prototype.connect = function (target, ...rest) {
    // The stadium's way out ends in a limiter; the app has sounds of its own.
    if (target instanceof AudioDestinationNode && this instanceof DynamicsCompressorNode) {
      const ear = connect.call(this, this.context.createAnalyser()), wave = new Float32Array(ear.fftSize);
      window.loudness = () => { ear.getFloatTimeDomainData(wave); return Math.max(...wave); };
    }
    return connect.call(this, target, ...rest);
  };
};

(async () => {
  if (!process.argv[2]) throw Error('Pass the path to a built Super Productivity checkout.');
  const app = await startApp(process.argv[2]), { page, context } = app, errors = [];
  try {
    await context.addInitScript(listen);
    page.on('console', message => { if (message.type() === 'error' && message.text().includes('stadium-mode')) errors.push(message.text()); });
    const shot = async name => { await page.waitForTimeout(700); await page.screenshot({ path: path.join(os.tmpdir(), `stadium-mode-live-${name}.png`) }); };
    const dialog = page.locator('mat-dialog-container'), slider = dialog.getByLabel('Volume');
    const task = title => page.locator('task', { hasText: title }).first();
    /** Presses a key of the app on a task. */
    const press = async (title, key) => { await task(title).focus(); await page.keyboard.press(key); };
    /** Waits for a scene with these texts, and for something to hear with it. */
    const scene = async (...texts) => {
      let current = page.locator('.stm-scene');
      for (const text of texts) current = current.filter({ hasText: text });
      await current.waitFor();
      await page.waitForFunction(() => window.loudness() > 0.02);
    };
    const MINUTES = /4[78]'/; // the seconds tracked here start the 48th
    const lastLine = () => page.evaluate(() => window.said.filter(text => /[.!]/.test(text)).at(-1));

    // The welcome dialog opens by itself. The slider gives a sample, the button starts the show.
    const { id } = await app.install(path.resolve(__dirname, '..'));
    await dialog.getByText('Welcome to Stadium Mode!').waitFor();
    await shot('welcome');
    await slider.fill('60');
    await page.waitForFunction(() => window.loudness() > 0.005);
    await dialog.getByRole('button', { name: 'System voice' }).click();
    await scene('Now taking the field', 'Stadium Mode');

    await app.addTasks(['Finish the quarterly report 47m/2h', 'Call the dentist', 'Water the plants', 'Reply to Sam']);
    await press('quarterly report', 'y');
    await scene('Now taking the field', 'Finish the quarterly report');
    await press('quarterly report', 'y');
    await scene('Half time', 'Finish the quarterly report', MINUTES);
    await press('quarterly report', 'y');
    await scene('Second half');
    await press('Call the dentist', 'y');
    await scene('Substitution', '▼ Finish the quarterly report', '▲ Call the dentist');

    // Finishing the running task is one goal, and no half time.
    await press('Call the dentist', 'd');
    await scene('al!', 'Call the dentist');
    await shot('goal');
    await press('quarterly report', 'd');
    await scene('al!', MINUTES, 'Double!');
    assert.match(await lastLine(), /Finish the quarterly report!.*That is a double!.*ahead of schedule/);

    await press('Water the plants', 's');
    await page.locator('dialog-schedule-task').getByRole('button', { name: 'Tomorrow' }).click();
    await scene('Added time', '+1', 'Water the plants');
    await dialog.waitFor({ state: 'detached' });
    await press('Reply to Sam', 'Backspace');
    await page.locator('dialog-confirm [e2e="confirmBtn"]').click();
    await scene('Reply to Sam');
    assert.match(await lastLine(), /red.*Reply to Sam/i);

    // The final score comes from the app's data, right before the app archives the day.
    await page.goto(`${app.base}/#/tag/TODAY/daily-summary`); // the button for it is an option, off in new installs
    await page.locator('daily-summary button[mat-flat-button][color="primary"]').last().click();
    await scene('Full time', '2 goals', "Call the dentist", "Finish the quarterly report");
    await shot('full-time');
    assert.match(await lastLine(), /full time! 2 goals today!/);
    await page.waitForURL(/TODAY\/tasks/);

    // The megaphone in the header opens the same dialog; muting is remembered.
    await page.locator('plugin-header-btns button', { hasText: 'campaign' }).first().click();
    await dialog.getByRole('button', { name: 'Mute' }).click();
    await page.waitForFunction(() => window.loudness() < 0.001);
    await page.reload();
    await app.addTasks(['Quiet one']);
    await press('Quiet one', 'd');
    await page.waitForTimeout(500);
    assert.deepEqual([await page.locator('.stm-overlay').count(), await page.evaluate(() => window.said.length)], [0, 0]);
    await app.openPluginSettings();
    await app.pluginRow(id).locator('button:has(mat-icon:text("settings"))').click();
    await dialog.getByText('Currently: Mute').waitFor();
    assert.equal(await slider.inputValue(), '60');
    await dialog.getByRole('button', { name: 'System voice' }).click();
    await scene('Now taking the field', 'Stadium Mode');
    await app.pluginRow(id).getByRole('switch').click();
    await page.locator('.stm-overlay').waitFor({ state: 'detached' });
    assert.deepEqual([app.errors, errors], [[], []]);
    console.log(`PASS: real app install, welcome dialog with volume, kick off, half time, second half, substitution, goals, delay, red card, full time from the app's data, mute across a reload, gear button, removal on disable. Screenshots in ${os.tmpdir()}`);
  } catch (error) {
    await page.screenshot({ path: path.join(os.tmpdir(), 'stadium-mode-live-failed.png') }).catch(() => {});
    throw Object.assign(error, { pluginErrors: errors });
  } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
