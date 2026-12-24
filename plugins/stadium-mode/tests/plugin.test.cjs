// Runs plugin.js the way Super Productivity does (new Function with PluginAPI in scope)
// against fake audio and speech, then fires hooks and checks what the stadium does.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const code = fs.readFileSync(path.join(__dirname, '../plugin.js'), 'utf8');

const NEURAL_KEY = 'ridonculous-stadium-mode-neural-voice';
const MUTE_KEY = 'ridonculous-stadium-mode-muted';
const VOLUME_KEY = 'ridonculous-stadium-mode-volume';

// The parameters each kind of audio node really has, so setting anything else fails here too.
const PARAMS = {
  Gain: ['gain'], BiquadFilter: ['frequency', 'Q', 'gain'], Oscillator: ['frequency', 'detune'], BufferSource: ['playbackRate', 'detune'], StereoPanner: ['pan'],
  Delay: ['delayTime'], DynamicsCompressor: ['threshold', 'ratio', 'attack', 'release'], Convolver: [], WaveShaper: [],
};
// A crowd's recording is known by its length in seconds.
const CROWDS = { 5: 'murmur', 3.8: 'cheer', 2.2: 'ooh', 3.2: 'boo', 1: 'charge' };

const fakeAudio = (log) => {
  class AudioContext {
    constructor(channels, length, sampleRate = 8000) { Object.assign(this, { length, sampleRate, currentTime: 0, state: 'suspended', destination: {} }); }
    resume() { this.state = 'running'; }
    close() { log.closed = true; }
    startRendering() {
      const recording = { crowd: CROWDS[this.length / this.sampleRate] };
      log.recorded.push(recording.crowd);
      return Promise.resolve(recording);
    }
    createPeriodicWave() { return {}; }
    createBuffer() { return { duration: 1, getChannelData: () => new Float32Array(8), copyToChannel() { this.isSpeech = true; } }; }
  }
  for (const [kind, params] of Object.entries(PARAMS)) {
    AudioContext.prototype[`create${kind}`] = function () {
      const node = { kind, context: this, connect() {}, setPeriodicWave() {} };
      for (const name of params) {
        node[name] = { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, setValueCurveAtTime() {}, setTargetAtTime(value) { this.value = value; } };
      }
      if (kind === 'DynamicsCompressor') log.limiters.push(node);
      // Only what is started in the stadium is heard, not what a recording is made of.
      node.start = () => this.length === undefined && log.sources.push(node);
      node.stop = () => node.onended?.();
      log.nodes.push(node);
      return node;
    };
  }
  return AudioContext;
};

// Just enough DOM for the big screen: elements with children, text and remove().
const fakeElement = (tag) => ({
  tag, className: '', style: {}, children: [], parent: null, attributes: {},
  get textContent() { return this.children.map((child) => (typeof child === 'string' ? child : child.textContent)).join(''); },
  setAttribute(name, value) { this.attributes[name] = value; },
  append(...nodes) { for (const node of nodes) { if (typeof node !== 'string') node.parent = this; this.children.push(node); } },
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this); this.parent = null; },
});

const flush = () => new Promise((resolve) => setImmediate(resolve));
const NOON = new Date('2026-12-23T12:00').getTime();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const withClock = (t) => t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOON });
const dayStr = (time) => { const d = new Date(time); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const DANIEL = { name: 'Daniel', lang: 'en-GB', localService: true };

/** Starts the plugin in a fresh app; `answer` is the button pressed in its dialog, `startOfDay` when the app's day starts. */
const load = async (t, { storage = new Map(), voices = [DANIEL], answer, tasks = [], archived = [], startOfDay = 0 } = {}) => {
  // spoken: main lines; echoes: the quieter repeats of an announcer's last word.
  const log = { spoken: [], echoes: [], utterances: [], nodes: [], limiters: [], sources: [], recorded: [], cancels: 0, closed: false, snacks: [], workers: [], dialogs: [] };
  const hooks = {};
  const buttons = [];
  const listeners = [];
  const app = { tasks, archived };
  let unload;
  let configure;
  const AudioContext = fakeAudio(log);
  globalThis.window = {
    AudioContext,
    OfflineAudioContext: AudioContext,
    navigator: { onLine: true },
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    speechSynthesis: {
      // The echo of a line repeats its last word.
      speak: (utterance) => {
        log.utterances.push(utterance);
        utterance.isEcho = !/[!.]/.test(utterance.text);
        (utterance.isEcho ? log.echoes : log.spoken).push(utterance.text);
      },
      cancel: () => { log.cancels++; },
      getVoices: () => voices,
    },
    localStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    // The neural voice worker: tests read what it was asked to say and answer for it.
    Worker: class {
      constructor(url, options) { Object.assign(this, { url, options, sent: [], terminated: false }); log.workers.push(this); }
      postMessage(message) { this.sent.push(message); }
      terminate() { this.terminated = true; }
    },
    Blob: class { constructor(parts) { this.code = parts.join(''); } },
    URL: { createObjectURL: (blob) => blob },
    document: {
      createElement: fakeElement, body: fakeElement('body'),
      addEventListener: (type, fn) => listeners.push([type, fn]),
      removeEventListener: (type, fn) => listeners.splice(listeners.findIndex(([, other]) => other === fn), 1),
    },
  };
  const api = {
    registerHook: (name, fn) => { hooks[name] = fn; },
    registerHeaderButton: (cfg) => buttons.push(cfg),
    registerConfigHandler: (fn) => { configure = fn; },
    showSnack: (snack) => log.snacks.push(snack.msg),
    onUnload: (fn) => { unload = fn; },
    openDialog: async (cfg) => { log.dialogs.push(cfg); return answer; },
    getTasks: async () => app.tasks,
    getArchivedTasks: async () => app.archived,
    getDayContext: async () => ({ todayStr: dayStr(Date.now() - startOfDay), startOfNextDayDiffMs: startOfDay }),
  };
  new Function('plugin', 'PluginAPI', code)(api, api);
  t.after(() => unload());
  await flush();
  const lastUtterance = () => log.utterances.filter((utterance) => !utterance.isEcho).at(-1);
  const body = window.document.body;
  return {
    log, hooks, buttons, storage, app, body, listeners, lastUtterance,
    configure: () => configure(),
    unload: () => unload(),
    last: () => log.spoken.at(-1),
    // Simulates the speech engine finishing the latest main line.
    finishSpeaking: () => lastUtterance().onend?.(),
    /** The crowds and the phrases of the neural announcer heard so far. */
    crowds: () => log.sources.map((source) => source.buffer?.crowd).filter(Boolean),
    phrases: () => log.sources.filter((source) => source.buffer?.isSpeech),
    /** The loudness of the way out. */
    level: () => log.nodes.find((node) => node.kind === 'Gain' && node.context === log.limiters[0].context).gain.value,
    /** Moves the volume slider of the open dialog, like the browser reports it. */
    slide: (type, value) => {
      const [, id] = log.dialogs.at(-1).htmlContent.match(/id="([^"]+)" type="range"/);
      for (const [on, fn] of [...listeners]) if (on === type) fn({ type, target: { id, value: String(value) } });
    },
    /** The scene on the big screen: its look and the text of its parts, or null. */
    screen: () => {
      const scene = body.children[0]?.children.find((child) => child.className.startsWith('stm-scene'));
      return scene ? { look: scene.className.split('stm-').at(-1), text: scene.children.map((child) => child.textContent).filter(Boolean) } : null;
    },
  };
};

const task = (overrides = {}) => ({ id: 't1', title: 'Write the quarterly report', projectId: 'p1', isDone: false, timeEstimate: 0, timeSpent: 0, ...overrides });
const quiet = () => new Map([[NEURAL_KEY, 'false']]);

test('completing a task scores a goal with crowd noise and the task title', async (t) => {
  const s = await load(t);
  s.hooks.taskComplete({ taskId: 't1', task: task({ isDone: true }) });
  assert.match(s.last(), /Write the quarterly report/);
  assert.match(s.last(), /GOAL|net|finish|corner|done it/i);
  await flush();
  assert.deepEqual(s.crowds(), ['cheer']);
});

test('quick completions build a combo that resets after the window', async (t) => {
  withClock(t);
  const s = await load(t);
  s.hooks.taskComplete({ task: task({ id: 'a' }) });
  s.hooks.taskComplete({ task: task({ id: 'b' }) });
  assert.match(s.last(), /double/i);
  s.hooks.taskComplete({ task: task({ id: 'c' }) });
  assert.match(s.last(), /HAT TRICK/);
  s.hooks.taskComplete({ task: task({ id: 'd' }) });
  assert.match(s.last(), /4 in a row/);
  t.mock.timers.tick(91_000);
  s.hooks.taskComplete({ task: task({ id: 'e' }) });
  assert.doesNotMatch(s.last(), /double|HAT TRICK|in a row/i);
});

test('the announcer notices pace against the estimate', async (t) => {
  const s = await load(t);
  s.hooks.taskComplete({ task: task({ timeEstimate: HOUR, timeSpent: 20 * MINUTE }) });
  assert.match(s.last(), /ahead of schedule/);
  s.hooks.taskComplete({ task: task({ timeEstimate: 10 * MINUTE, timeSpent: 30 * MINUTE }) });
  assert.match(s.last(), /extra time/);
});

test('starting, switching, pausing and coming back get kickoff, substitution, half time and second half', async (t) => {
  withClock(t);
  const s = await load(t);
  const a = task({ id: 'a', title: 'Alpha' });
  const b = task({ id: 'b', title: 'Bravo' });
  const change = (current, previous) => {
    s.hooks.currentTaskChange({ current, previous });
    t.mock.timers.tick(300);
    return s.last();
  };
  s.hooks.currentTaskChange({ current: a, previous: null });
  assert.equal(s.log.spoken.length, 0, 'waits for a possible completion first');
  t.mock.timers.tick(300);
  assert.match(s.last(), /Alpha/);
  assert.match(change(b, a), /Substitution.*Coming off\.\.\. Alpha!\.\.\. Coming on\.\.\. Bravo/);
  assert.match(change(null, b), /break|half time/);
  assert.match(change(b, null), /second half|return.*Bravo/);
  change(null, b);
  assert.doesNotMatch(change(a, null), /second half|return/, 'another task kicks off as usual');
});

test('finishing the running task is a goal, not half time or a substitution', async (t) => {
  withClock(t);
  const s = await load(t);
  const a = task({ id: 'a', title: 'Alpha' });
  // The host may report the stop before or after the completion, with a stale isDone.
  s.hooks.currentTaskChange({ current: null, previous: a });
  s.hooks.taskComplete({ task: { ...a, isDone: true } });
  t.mock.timers.tick(300);
  assert.equal(s.log.spoken.length, 1);
  assert.equal(s.screen().look, 'goal');

  // With "auto start next task" on, the kickoff queues behind the goal instead of cutting it off.
  s.hooks.taskComplete({ task: task({ id: 'b', title: 'Bravo', isDone: true }) });
  const cancelsAfterGoal = s.log.cancels;
  s.hooks.currentTaskChange({ current: task({ id: 'c', title: 'Charlie' }), previous: task({ id: 'b', title: 'Bravo' }) });
  t.mock.timers.tick(300);
  assert.match(s.last(), /Charlie/);
  assert.doesNotMatch(s.last(), /Substitution/);
  assert.equal(s.log.cancels, cancelsAfterGoal, 'goal commentary not interrupted');
});

test('reopening a finished task is a disallowed goal, a new project a transfer, and other edits stay quiet', async (t) => {
  withClock(t);
  const done = task({ id: 'done', isDone: true, doneOn: NOON });
  const givenUp = task({ id: 'givenUp', isDone: true, doneOn: NOON, wontDoOn: NOON });
  const s = await load(t, { tasks: [task(), done, givenUp] });
  s.hooks.taskUpdate({ task: { ...givenUp, isDone: false, doneOn: undefined }, changes: { isDone: false } });
  s.hooks.taskUpdate({ task: task({ isDone: true, doneOn: NOON }), changes: { isDone: true } });
  s.hooks.taskUpdate({ task: task({ isDone: true, doneOn: NOON, title: 'Renamed' }), changes: { title: 'Renamed' } });
  s.hooks.taskUpdate({ task: task({ id: 'unknown', projectId: 'p2' }), changes: { projectId: 'p2' } });
  assert.deepEqual(s.log.spoken, [], '"won\'t do" was no goal, and taskComplete celebrates the real ones');
  s.hooks.taskUpdate({ task: { ...done, isDone: false, doneOn: undefined }, changes: { isDone: false } });
  assert.match(s.last(), /disallowed/);
  s.hooks.taskUpdate({ task: task({ projectId: 'p2' }), changes: { projectId: 'p2' } });
  assert.match(s.last(), /transfer/);
  await flush();
  assert.deepEqual(s.crowds(), ['boo', 'ooh']);
});

test('only a later day for a task that already had one is a delay', async (t) => {
  withClock(t);
  const at = (time) => new Date(time).getTime();
  const replan = async (before, after, startOfDay = 0) => {
    const s = await load(t, { storage: quiet(), tasks: [task(before)], startOfDay });
    s.hooks.taskUpdate({ task: task(after), changes: after });
    return s.screen() && s.screen().text.slice(1, 3).join(' ');
  };
  assert.equal(await replan({ dueDay: '2026-12-23' }, { dueDay: '2026-12-24' }), '+1 day');
  assert.equal(await replan({ dueDay: '2026-12-23' }, { dueDay: '2027-01-02' }), '+10 days');
  assert.equal(await replan({ dueDay: '2026-12-20' }, { dueDay: '2026-12-24' }), '+4 days', 'counted from the day it was due');
  assert.equal(await replan({ dueWithTime: at('2026-12-23T18:00') }, { dueWithTime: at('2026-12-24T09:00') }), '+1 day');
  assert.equal(await replan({ dueDay: '2026-12-23' }, { dueWithTime: at('2026-12-25T09:00') }), '+2 days');
  assert.equal(await replan({}, { dueDay: '2026-12-24' }), null, 'a first plan');
  assert.equal(await replan({ dueDay: '2026-12-28' }, { dueDay: '2026-12-24' }), null, 'earlier');
  assert.equal(await replan({ dueDay: '2026-12-20' }, { dueDay: '2026-12-23' }), null, 'an overdue task comes back to today');
  assert.equal(await replan({ dueWithTime: at('2026-12-23T14:00') }, { dueWithTime: at('2026-12-23T18:00') }), null, 'later today');
  assert.equal(await replan({ dueDay: '2026-12-23' }, {}), null, 'unscheduled');
  assert.equal(await replan({ dueDay: '2026-12-23' }, { dueWithTime: at('2026-12-24T02:00') }, 4 * HOUR), null, 'the day ends at four in the morning');
});

test('a plan made without an update hook, like "add to today", still counts as the day it was due', async (t) => {
  withClock(t);
  const s = await load(t, { storage: quiet(), tasks: [task()] });
  s.app.tasks = [task({ dueDay: '2026-12-23' })];
  s.hooks.dataChanged();
  await flush();
  s.hooks.taskUpdate({ task: task({ dueDay: '2026-12-25' }), changes: { dueDay: '2026-12-25' } });
  assert.deepEqual(s.screen(), { look: 'board', text: ['Added time', '+2', 'days', 'Write the quarterly report'] });
  s.hooks.dataChanged(); // back to the 23rd
  await flush();
  t.mock.timers.tick(24 * HOUR);
  s.hooks.dayChange({});
  await flush();
  s.hooks.taskUpdate({ task: task({ dueDay: '2026-12-24' }), changes: { dueDay: '2026-12-24' } });
  assert.equal(s.screen(), null, 'overnight, that became today');
});

test('deleting tasks shows red cards', async (t) => {
  const s = await load(t, { tasks: [task()] });
  s.hooks.taskDelete({ taskId: 't1' });
  assert.match(s.last(), /red.*Write the quarterly report/i);
  s.hooks.taskDelete({ taskIds: ['a', 'b', 'c'] });
  assert.match(s.last(), /3 tasks sent off/);
});

test('full time counts what was really done that day, also in the archive', async (t) => {
  withClock(t);
  const scored = (id, title, doneOn, more) => task({ id, title, isDone: true, doneOn, ...more });
  const s = await load(t, {
    storage: quiet(),
    startOfDay: 4 * HOUR,
    tasks: [
      task({ title: 'Still open' }),
      scored('a', 'Report', NOON - HOUR, { timeSpent: 125 * MINUTE }),
      scored('b', 'Given up', NOON - HOUR, { wontDoOn: NOON - HOUR }),
      scored('c', 'Party', new Date('2026-12-23T02:00').getTime(), { timeSpent: 61_000 }),
    ],
    archived: [scored('d', 'Dentist', NOON - 2 * HOUR), scored('e', 'Long ago', NOON - 100 * HOUR)],
  });
  await s.hooks.finishDay({ date: '2026-12-23' });
  assert.match(s.last(), /full time! 2 goals today!/);
  assert.deepEqual(s.screen(), { look: 'board', text: ['Full time', '2 goals', "DentistReport90+35'"] }, 'in the order they were scored');
  await s.hooks.finishDay({ date: '2026-12-22' });
  assert.match(s.last(), /full time! 1 goal!/, 'finishing yesterday, which ended at four');
  assert.deepEqual(s.screen().text, ['Full time', '1 goal', "Party2'"]);
  await s.hooks.finishDay({ date: '2026-12-21' });
  assert.match(s.last(), /goalless draw/);
  assert.deepEqual(s.screen().text, ['Full time', '0 goals']);
  s.app.tasks = Array.from({ length: 9 }, (_, i) => scored(`x${i}`, `Goal ${i + 1},`, NOON + i));
  await s.hooks.finishDay({ date: '2026-12-23' });
  assert.match(s.screen().text[2], /Goal 1,Goal 2,Goal 3,Goal 4,and 6 more|Dentist,?Goal 1,Goal 2,Goal 3,Goal 4,and 5 more/);
  t.mock.timers.tick(5900);
  assert.ok(s.screen(), 'stays long enough to read');
  t.mock.timers.tick(100);
  assert.equal(s.screen(), null);
});

test('the header button mutes everything and remembers the choice', async (t) => {
  const s = await load(t, { storage: quiet(), answer: 'Mute', tasks: [task({ isDone: true, doneOn: Date.now() })] });
  assert.equal(s.log.dialogs.length, 0, 'no welcome dialog for a returning user');
  assert.equal(s.buttons.length, 1);
  await s.buttons[0].onClick();
  assert.equal(s.storage.get(MUTE_KEY), 'true');
  assert.deepEqual(s.log.snacks, ['Stadium Mode muted']);
  s.hooks.taskComplete({ task: task() });
  s.hooks.taskDelete({ taskId: 'x' });
  await s.hooks.finishDay({ date: dayStr(Date.now()) });
  await flush();
  assert.equal(s.log.spoken.length, 0);
  assert.equal(s.log.sources.length, 0);

  const reloaded = await load(t, { storage: s.storage, answer: 'System voice' });
  reloaded.hooks.taskComplete({ task: task() });
  assert.equal(reloaded.log.spoken.length, 0, 'still muted after reload');
  await reloaded.configure();
  assert.match(reloaded.log.dialogs[0].htmlContent, /Currently: <strong>Mute/, 'the gear in the plugin list opens the same dialog');
  assert.match(reloaded.last(), /Stadium Mode/);
});

test('the slider sets the volume of the crowd and the announcer, and is remembered', async (t) => {
  withClock(t);
  const s = await load(t, { storage: quiet(), answer: undefined });
  s.hooks.taskComplete({ task: task() });
  const full = s.level();
  assert.equal(s.lastUtterance().volume, 1);
  await s.buttons[0].onClick();
  s.slide('input', 50);
  assert.equal(s.level(), full / 4, 'half way sounds half as loud');
  const heard = s.log.sources.length;
  s.slide('change', 50);
  assert.ok(s.log.sources.length > heard, 'a whistle to judge it by');
  s.hooks.taskComplete({ task: task() });
  assert.equal(s.lastUtterance().volume, 0.25);
  assert.ok(s.log.utterances.at(-1).volume < 0.25, 'the echo follows');
  for (const [, fn] of s.listeners) fn({ type: 'input', target: { id: 'another-slider', value: '7' } });
  assert.equal(s.storage.get(VOLUME_KEY), '50');

  const reloaded = await load(t, { storage: s.storage });
  await reloaded.buttons[0].onClick();
  assert.match(reloaded.log.dialogs[0].htmlContent, /type="range"[^>]* value="50"/);
  reloaded.slide('input', 0);
  reloaded.hooks.taskComplete({ task: task() });
  assert.equal(reloaded.screen().look, 'goal', 'silent, but still on the big screen');
  assert.equal(reloaded.level(), 0);
  reloaded.unload();
  assert.deepEqual(reloaded.listeners, []);

  s.storage.set(VOLUME_KEY, 'loud');
  const odd = await load(t, { storage: s.storage });
  odd.hooks.taskComplete({ task: task() });
  assert.equal(odd.level(), full, 'an unreadable value is full volume');
});

test('crowds are recorded ahead of the match, and again after each use', async (t) => {
  withClock(t);
  const s = await load(t, { storage: quiet(), answer: 'Mute' });
  assert.deepEqual(s.log.recorded, [], 'not while the app is still starting');
  t.mock.timers.tick(3000);
  await flush();
  assert.deepEqual(s.log.recorded.toSorted(), ['boo', 'charge', 'cheer', 'murmur', 'ooh']);
  s.log.recorded.length = 0;
  s.hooks.taskComplete({ task: task() });
  s.hooks.taskComplete({ task: task() });
  await flush();
  assert.deepEqual(s.log.recorded, [], 'the recording is ready');
  for (const source of s.log.sources.filter((source) => source.buffer?.crowd)) source.onended();
  assert.deepEqual(s.log.recorded, ['cheer'], 'one new cheer for the next goals');
  await s.buttons[0].onClick();
  assert.equal(s.level(), 0, 'muting also silences what is still playing');

  const muted = await load(t, { storage: s.storage });
  t.mock.timers.tick(3000);
  await flush();
  assert.deepEqual(muted.log.recorded, []);
});

test('a second copy in the same page stays silent until the first one unloads', async (t) => {
  const first = await load(t);
  const buttons = [];
  const hooks = [];
  let unload;
  const api = {
    registerHook: (name) => hooks.push(name), registerHeaderButton: (cfg) => buttons.push(cfg), showSnack() {}, onUnload: (fn) => { unload = fn; }, openDialog: async () => {},
    getTasks: async () => [], getDayContext: async () => ({ todayStr: '2026-12-23', startOfNextDayDiffMs: 0 }),
  };
  const run = () => new Function('plugin', 'PluginAPI', code)(api, api);
  run();
  assert.deepEqual([buttons.length, hooks.length], [0, 0], 'no duplicate buttons or hooks');
  first.unload();
  run();
  assert.equal(buttons.length, 1, 'loads again after a real unload, e.g. disable and enable');
  unload();
});

test('unloading stops pending commentary, speech and audio', async (t) => {
  withClock(t);
  const errors = t.mock.method(console, 'error', () => {});
  const s = await load(t);
  s.hooks.taskComplete({ task: task() });
  s.hooks.currentTaskChange({ current: task({ id: 'b' }), previous: null });
  s.unload();
  t.mock.timers.tick(3000);
  await flush();
  assert.equal(s.log.spoken.length, 1, 'no kickoff after unload');
  assert.deepEqual(s.crowds(), [], 'no cheer that was still being recorded');
  assert.equal(errors.mock.callCount(), 0);
  assert.ok(s.log.cancels > 1);
  assert.ok(s.log.closed);
});

test('a task that scored earlier, was undone and replayed still gets half time', async (t) => {
  withClock(t);
  const a = task({ id: 'a', title: 'Alpha' });
  const s = await load(t, { tasks: [a] });
  s.hooks.taskComplete({ task: { ...a, isDone: true } });
  s.hooks.taskUpdate({ task: { ...a, isDone: true, doneOn: NOON }, changes: { isDone: true } });
  s.hooks.taskUpdate({ task: a, changes: { isDone: false } });
  assert.match(s.last(), /disallowed/, 'right after the goal, too');
  t.mock.timers.tick(5000);
  s.hooks.currentTaskChange({ current: a, previous: null });
  t.mock.timers.tick(300);
  s.hooks.currentTaskChange({ current: null, previous: a });
  t.mock.timers.tick(300);
  assert.match(s.last(), /break|half time/);
});

test('deleting the running task, or the task its running subtask belongs to, is a red card, not half time', async (t) => {
  withClock(t);
  const s = await load(t);
  for (const running of [task({ id: 'a', title: 'Alpha' }), task({ id: 'step', title: 'Step', parentId: 'a' })]) {
    const said = s.log.spoken.length;
    s.hooks.taskDelete({ taskId: 'a' });
    s.hooks.currentTaskChange({ current: null, previous: running });
    t.mock.timers.tick(300);
    assert.equal(s.log.spoken.length, said + 1);
    assert.match(s.last(), /red/i);
    t.mock.timers.tick(5000);
  }
});

test('without any speech voice, a one-time snack explains the silent announcer', async (t) => {
  const s = await load(t, { voices: [] });
  s.hooks.taskComplete({ task: task() });
  s.hooks.taskComplete({ task: task() });
  assert.equal(s.log.snacks.length, 1);
  assert.match(s.log.snacks[0], /no speech voice/);
  await flush();
  assert.deepEqual(s.crowds(), ['cheer', 'cheer'], 'crowd still plays');
});

test('the announcer reads every line slow and deep with a stadium echo', async (t) => {
  withClock(t);
  const s = await load(t);
  s.hooks.currentTaskChange({ current: task({ title: 'Alpha' }), previous: null });
  t.mock.timers.tick(300);
  const announcer = s.lastUtterance();
  assert.ok(announcer.pitch < 1 && announcer.rate < 1);
  assert.deepEqual(s.log.echoes, ['Alpha', 'Alpha']);
  assert.ok(s.log.utterances.at(-1).volume < s.log.utterances.at(-2).volume, 'echo fades');

  s.hooks.taskComplete({ task: task({ isDone: true }) });
  const goal = s.lastUtterance();
  assert.ok(goal.pitch < 1 && goal.rate < 1, 'the goal call is the announcer too');
  assert.equal(s.log.echoes.length, 4, 'the goal call echoes off the stands');
});

test('an English voice reads the lines, on this device if there is one, and a deep one if possible', async (t) => {
  const voice = (name, lang, localService = true) => ({ name, lang, localService });
  const [anna, samantha, online, david] = [voice('Anna', 'de-DE'), voice('Samantha', 'en-US'), voice('Online Guy', 'en-US', false), voice('Microsoft David', 'en-US')];
  const reads = async (voices) => {
    const s = await load(t, { voices });
    s.hooks.taskComplete({ task: task() });
    return s.lastUtterance().voice;
  };
  assert.equal(await reads([anna, online, samantha, david]), david);
  assert.equal(await reads([anna, online, samantha]), samantha, 'titles stay on this device');
  assert.equal(await reads([anna, online]), online);
  assert.equal(await reads([anna]), undefined, 'the system decides');
});

test('the crowd answers when the announcer finishes, but not for a cut-off line', async (t) => {
  withClock(t);
  const s = await load(t, { tasks: [task({ isDone: true, doneOn: NOON })] });
  await s.hooks.finishDay({ date: '2026-12-23' });
  await flush();
  assert.deepEqual(s.crowds(), ['murmur']);
  s.finishSpeaking();
  await flush();
  assert.deepEqual(s.crowds(), ['murmur', 'cheer'], 'cheer after full time is called');

  s.hooks.currentTaskChange({ current: task({ title: 'Alpha' }), previous: null });
  t.mock.timers.tick(300);
  const kickoff = s.lastUtterance();
  s.hooks.taskDelete({ taskId: 'x' });
  await flush();
  const afterCut = s.log.sources.length;
  kickoff.onend();
  await flush();
  assert.equal(s.log.sources.length, afterCut, 'no organ for an interrupted kickoff');
});

test('without voices the outro plays right away; after unload it never plays', async (t) => {
  withClock(t);
  const silent = await load(t, { voices: [] });
  await silent.hooks.finishDay({ date: '2026-12-23' });
  await flush();
  assert.equal(silent.log.utterances.length, 0);
  assert.deepEqual(silent.crowds().toSorted(), ['boo', 'murmur']);

  const s = await load(t);
  await s.hooks.finishDay({ date: '2026-12-23' });
  s.unload();
  const started = s.log.sources.length;
  s.finishSpeaking();
  await flush();
  assert.equal(s.log.sources.length, started);
});

test('the first run asks for a voice and only downloads Michael after that answer', async (t) => {
  const closed = await load(t);
  assert.equal(closed.log.dialogs.length, 1, 'welcome dialog opens by itself');
  assert.match(closed.log.dialogs[0].htmlContent, /110 MB.*cdn\.jsdelivr\.net.*huggingface\.co/s);
  assert.equal(closed.log.workers.length, 0, 'nothing downloaded without consent');
  assert.equal((await load(t, { storage: closed.storage })).log.dialogs.length, 0, 'closing it counts as an answer');

  const muted = await load(t, { answer: 'Mute' });
  assert.equal((await load(t, { storage: muted.storage })).log.dialogs.length, 0, 'muting counts as an answer');

  const accepted = await load(t, { answer: 'Michael (neural)' });
  assert.equal(accepted.storage.get(NEURAL_KEY), 'true');
  const [worker] = accepted.log.workers;
  assert.match(worker.url.code, /kokoro-js@1\.2\.1/);
  assert.equal(worker.options.type, 'module');

  const back = await load(t, { storage: accepted.storage, answer: 'System voice' });
  await back.buttons[0].onClick();
  assert.equal(back.storage.get(NEURAL_KEY), 'false');
  assert.ok(back.log.workers[0].terminated, 'switching back stops the worker');
});

const neural = () => new Map([[NEURAL_KEY, 'true']]);

// Answers every worker job, including the ones each answer triggers, like the one-at-a-time warm-up.
const answerAll = async (worker) => {
  for (let i = 0; i < worker.sent.length && i < 200; i++) {
    worker.onmessage({ data: { id: worker.sent[i].id, audio: new Float32Array(10), rate: 24000 } });
    await flush();
  }
};

test('once ready, the announcer is generated phrase by phrase, played, and cached', async (t) => {
  withClock(t);
  t.mock.method(Math, 'random', () => 0); // same kickoff line both times
  const s = await load(t, { storage: neural() });
  const [worker] = s.log.workers;
  assert.ok(worker, 'loads from cache on startup');
  s.hooks.currentTaskChange({ current: task({ title: 'Early' }), previous: null });
  t.mock.timers.tick(300);
  assert.match(s.last(), /Early/, 'system voice while the model is still loading');
  assert.equal(worker.sent.length, 0);
  worker.onmessage({ data: { ready: true } });
  s.log.spoken.length = 0;

  s.hooks.currentTaskChange({ current: task({ title: 'Alpha' }), previous: null });
  t.mock.timers.tick(300);
  assert.equal(s.log.spoken.length, 0, 'no system voice for the announcer');
  await answerAll(worker);
  const order = worker.sent.map((m) => `${m.voice}: ${m.text}`);
  assert.ok(order.indexOf('am_michael: Alpha!') > 1, `the intro goes first: ${order}`);
  assert.ok(order.every((job) => job.startsWith('am_michael: ')), `only Michael: ${order}`);
  assert.equal(s.phrases().length, 3, 'phrases play over the PA');

  // A repeated intro is served from the cache instead of being generated again.
  const sentBefore = worker.sent.length;
  s.hooks.currentTaskChange({ current: task({ id: 'b', title: 'Alpha' }), previous: null });
  t.mock.timers.tick(300);
  assert.equal(worker.sent.length, sentBefore);

  const titles = () => worker.sent.filter((m) => m.text === 'Alpha!').length;
  const playedBefore = s.phrases().length;
  s.hooks.taskComplete({ task: task({ title: 'Alpha', isDone: true }) });
  await answerAll(worker);
  assert.equal(s.log.spoken.length, 0, 'Michael calls the goal, not the system voice');
  assert.equal(titles(), 1, "the goal reuses the kick off's title clip");
  assert.ok(s.phrases().length > playedBefore, 'the goal call plays over the PA');
});

test('once ready, the fixed announcer phrases are prepared one at a time', async (t) => {
  const s = await load(t, { storage: neural() });
  const [worker] = s.log.workers;
  worker.onmessage({ data: { ready: true } });
  await flush();
  assert.equal(worker.sent.length, 1, 'a live line never waits behind the whole warm-up');
  await answerAll(worker);
  const warmed = worker.sent.map((m) => m.text);
  assert.equal(warmed[0], 'Substitution', 'the line most likely to stall goes first');
  for (const phrase of ['Coming off', 'Ladies and gentlemen', 'for the second half', 'Sent off!', 'that is full time!', '1 day of added time!']) assert.ok(warmed.includes(phrase), `${phrase} in the warm-up: ${warmed}`);
  assert.ok(!warmed.some((text) => /[{}]|undefined/.test(text)), `titles are only generated live: ${warmed}`);
  assert.equal(new Set(warmed).size, warmed.length, 'each phrase once');
});

test('prepared announcer phrases survive a reload, task titles do not', async (t) => {
  withClock(t);
  t.mock.method(Math, 'random', () => 0);
  const store = new Map();
  const caches = { open: async () => ({ match: async (url) => store.get(url)?.clone(), put: async (url, res) => { store.set(url, res); } }) };
  const first = await load(t, { storage: neural() });
  Object.assign(window, { caches, Response });
  first.log.workers[0].onmessage({ data: { ready: true } });
  await flush();
  await answerAll(first.log.workers[0]);
  first.hooks.currentTaskChange({ current: task({ title: 'Secret plan' }), previous: null });
  t.mock.timers.tick(300);
  await flush();
  await answerAll(first.log.workers[0]);
  assert.ok(first.log.workers[0].sent.some((m) => m.text === 'Secret plan!'));
  assert.ok(store.size > 3, 'fixed phrases are stored');
  assert.ok(![...store.keys()].some((url) => decodeURIComponent(url).includes('Secret plan')), 'titles are never stored');

  const second = await load(t, { storage: first.storage });
  Object.assign(window, { caches, Response });
  second.log.workers[0].onmessage({ data: { ready: true } });
  await answerAll(second.log.workers[0]);
  assert.deepEqual(second.log.workers[0].sent, [], 'no warm-up generation after a reload');
});

test('a kick off right after a goal waits for the goal call to finish', async (t) => {
  withClock(t);
  const s = await load(t, { storage: neural() });
  const [worker] = s.log.workers;
  worker.onmessage({ data: { ready: true } });
  await flush();
  await answerAll(worker);
  const done = task({ isDone: true });
  s.hooks.taskComplete({ task: done });
  await flush();
  await answerAll(worker);
  const goalEnd = s.phrases().at(-1);
  s.hooks.currentTaskChange({ current: task({ id: 'b', title: 'Next' }), previous: done });
  t.mock.timers.tick(300);
  await flush();
  await answerAll(worker);
  const said = s.phrases().length;
  t.mock.timers.tick(5000);
  await flush();
  assert.equal(s.phrases().length, said, 'nothing is said while the goal call is on');
  goalEnd.onended();
  await flush();
  assert.ok(s.phrases().length > said, 'Michael follows once the goal call ends');
});

test('a new event cuts off a neural line, and a queued line still follows a cut-off one', async (t) => {
  withClock(t);
  const done = task({ id: 'x', isDone: true, doneOn: NOON });
  const s = await load(t, { storage: neural(), tasks: [done] });
  const [worker] = s.log.workers;
  worker.onmessage({ data: { ready: true } });
  await flush();
  await answerAll(worker);
  s.hooks.taskComplete({ task: task({ isDone: true }) });
  await flush();
  await answerAll(worker);
  const said = s.phrases().length;
  s.hooks.taskDelete({ taskId: 'y' }); // cuts the goal call off: its sources are stopped
  await flush();
  await answerAll(worker);
  assert.ok(s.phrases().length > said, 'the red card call plays');
  s.hooks.taskComplete({ task: done });
  s.hooks.taskUpdate({ task: { ...done, isDone: false }, changes: { isDone: false } }); // VAR cuts the goal off before it plays
  await flush();
  await answerAll(worker);
  const afterVar = s.phrases().length;
  s.phrases().at(-1).onended();
  s.hooks.currentTaskChange({ current: task({ id: 'n', title: 'Next' }), previous: done });
  t.mock.timers.tick(300);
  await flush();
  await answerAll(worker);
  assert.ok(s.phrases().length > afterVar, 'nothing on air is left waiting forever');
});

test('if the neural voice fails to load, the system voice takes over', async (t) => {
  withClock(t);
  const s = await load(t, { storage: neural() });
  s.log.workers[0].onerror({ message: 'network down' });
  assert.match(s.log.snacks.at(-1), /could not be loaded/);
  s.hooks.currentTaskChange({ current: task({ title: 'Alpha' }), previous: null });
  t.mock.timers.tick(300);
  assert.match(s.last(), /Alpha/);
  assert.equal((await load(t, { storage: s.storage })).log.workers.length, 0, 'the next start does not fail again');

  const offline = await load(t, { storage: neural() });
  window.navigator.onLine = false;
  offline.log.workers[0].onerror({ message: 'network down' });
  assert.equal((await load(t, { storage: offline.storage })).log.workers.length, 1, 'being offline is worth another try');
});

test('a muted start does not load the neural voices', async (t) => {
  const s = await load(t, { storage: new Map([[NEURAL_KEY, 'true'], [MUTE_KEY, 'true']]) });
  assert.equal(s.log.workers.length, 0);
});

test('the big screen shows each event, with the combo stamp and the minutes played', async (t) => {
  withClock(t);
  const report = task({ timeSpent: 47 * MINUTE });
  const s = await load(t, { storage: quiet(), tasks: [report, task({ id: 't4', title: 'Delta', isDone: true, doneOn: NOON })] });
  const change = (current, previous) => {
    s.hooks.currentTaskChange({ current, previous });
    t.mock.timers.tick(300);
    return s.screen();
  };
  assert.deepEqual(change(report, null), { look: 'kickoff', text: ['Now taking the field', 'Write the quarterly report'] });
  assert.deepEqual(change(null, report), { look: 'board', text: ['Half time', "Write the quarterly report47'"] });
  assert.deepEqual(change(report, null), { look: 'kickoff', text: ['Second half', 'Write the quarterly report'] });
  assert.deepEqual(change(task({ id: 't2', title: 'Bravo' }), report), { look: 'board', text: ['Substitution', '▼ Write the quarterly report', '▲ Bravo'] });
  s.hooks.taskComplete({ task: report });
  assert.deepEqual(s.screen(), { look: 'goal', text: ['Gal!', "Write the quarterly report47'"] }, 'the ball is the O');
  s.hooks.taskComplete({ task: task({ id: 't2', title: 'Bravo' }) });
  assert.deepEqual(s.screen().text, ['Gal!', 'Bravo', 'Double!']);
  s.hooks.taskComplete({ task: task({ id: 't3', title: 'Charlie' }) });
  assert.deepEqual(s.screen().text, ['Gal!', 'Charlie', 'Hat trick!']);
  s.hooks.taskUpdate({ task: task({ id: 't4', title: 'Delta' }), changes: { isDone: false } });
  assert.deepEqual(s.screen(), { look: 'disallowed', text: ['VAR check', 'Delta', 'No goal'] });
  s.hooks.taskUpdate({ task: { ...report, projectId: 'p2' }, changes: { projectId: 'p2' } });
  assert.deepEqual(s.screen(), { look: 'transfer', text: ['Breaking', 'Shock transfer: Write the quarterly report'] });
  s.hooks.taskDelete({ taskId: 't1' });
  assert.deepEqual(s.screen(), { look: 'redCard', text: ['Write the quarterly report'] });
  s.hooks.taskDelete({ taskIds: ['a', 'b', 'c'] });
  assert.deepEqual(s.screen(), { look: 'redCard', text: ['×3'] });
  assert.equal(s.body.children[0].children.length, 2, 'one style and only the newest scene');
  assert.equal(s.body.children[0].attributes['aria-hidden'], 'true');
});

test('the big screen clears itself, stays dark while muted, and is removed on unload', async (t) => {
  withClock(t);
  const s = await load(t, { storage: new Map([[NEURAL_KEY, 'false'], [MUTE_KEY, 'true']]) });
  s.hooks.taskComplete({ task: task() });
  assert.equal(s.body.children.length, 0, 'muted: no overlay at all');
  const loud = await load(t, { storage: quiet() });
  loud.hooks.taskComplete({ task: task({ title: '<img src=x onerror=alert(1)>' }) });
  t.mock.timers.tick(2799);
  assert.equal(loud.screen().look, 'goal');
  t.mock.timers.tick(1);
  assert.equal(loud.screen(), null);
  loud.hooks.currentTaskChange({ current: task({ title: '<img src=x>' }), previous: null });
  t.mock.timers.tick(300);
  assert.deepEqual(loud.screen().text, ['Now taking the field', '<img src=x>'], 'titles are text, not HTML');
  loud.unload();
  assert.equal(loud.body.children.length, 0);
});

// Regression: during the warm-up, a substitution went silent after "Coming on" because the incoming title
// waited behind warm-up phrases, prepared titles and the jobs of the kick off it had cut off.
test('a new line is generated ahead of the warm-up and lines that were cut off', async (t) => {
  withClock(t);
  t.mock.method(Math, 'random', () => 0); // kick off: "Ladies and gentlemen... now taking the field... {title}!"
  const s = await load(t, { storage: neural() });
  const [worker] = s.log.workers;
  worker.onmessage({ data: { ready: true } });
  s.hooks.currentTaskChange({ current: task({ title: 'Alpha' }), previous: null });
  t.mock.timers.tick(300);
  await flush();
  s.hooks.currentTaskChange({ current: task({ id: 'b', title: 'Bravo' }), previous: task({ title: 'Alpha' }) });
  t.mock.timers.tick(300);
  await flush();
  await answerAll(worker);
  const order = worker.sent.map((m) => m.text);
  const at = (phrase) => order.indexOf(phrase);
  assert.ok(at('Bravo!') >= 0, `jobs: ${order}`);
  assert.ok(at('Bravo!') <= 4, `the new title is at most behind the job in flight and its own line: ${order.slice(0, 8)}`);
  assert.ok(at('Bravo!') < at('now taking the field'), 'ahead of the cut-off kick off');
});

test('a kick off right after a goal waits for the goal scene, and mute clears the screen', async (t) => {
  withClock(t);
  const s = await load(t, { storage: quiet(), answer: 'Mute' });
  s.hooks.taskComplete({ task: task({ isDone: true }) });
  s.hooks.currentTaskChange({ current: task({ id: 't2', title: 'Bravo' }), previous: task({ isDone: true }) });
  t.mock.timers.tick(300);
  assert.equal(s.screen().look, 'goal', 'the goal stays up while its call is still on');
  t.mock.timers.tick(2500);
  assert.deepEqual(s.screen(), { look: 'kickoff', text: ['Now taking the field', 'Bravo'] });
  await s.buttons[0].onClick();
  assert.equal(s.screen(), null, 'muting clears the screen');
});

test('a title cut off with "..." is not followed by a lone "!" phrase', async (t) => {
  withClock(t);
  const s = await load(t, { storage: neural() });
  const [worker] = s.log.workers;
  worker.onmessage({ data: { ready: true } });
  s.hooks.currentTaskChange({ current: task({ title: 'x'.repeat(80) }), previous: null });
  t.mock.timers.tick(300);
  await flush();
  await answerAll(worker);
  assert.ok(worker.sent.some((m) => /^x{57}$/.test(m.text)));
  assert.ok(!worker.sent.some((m) => !/\w/.test(m.text)), `phrases: ${worker.sent.map((m) => m.text)}`);
});

test("a goal call moves the kick off's title clip ahead of the warm-up", async (t) => {
  withClock(t);
  t.mock.method(Math, 'random', () => 0);
  const s = await load(t, { storage: neural() });
  const [worker] = s.log.workers;
  worker.onmessage({ data: { ready: true } });
  s.hooks.currentTaskChange({ current: task({ title: 'Alpha' }), previous: null });
  t.mock.timers.tick(300);
  s.hooks.taskComplete({ task: task({ title: 'Alpha', isDone: true }) });
  await flush();
  await answerAll(worker);
  const order = worker.sent.map((m) => m.text);
  const title = order.indexOf('Alpha!');
  assert.ok(title >= 0 && title <= 3, `the title right after GOAL!: ${order}`);
});
