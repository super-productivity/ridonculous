// Stadium Mode: a crowd and a stadium announcer for your task list.
// All sound is synthesized on this device (Web Audio + Web Speech). The optional neural voice downloads its code
// and model once, after the user confirms. Only a system voice can be an online one; see the README.

// Right after install, the app can run this file twice in the same page (an activation race in the host),
// which would double every button and every sound. A second copy steps aside until the first unloads.
// shortcut: page-wide flag; remove once the host activates a plugin only once.
const INSTANCE_FLAG = '__ridonculousStadiumMode';
if (window[INSTANCE_FLAG]) return;
window[INSTANCE_FLAG] = true;

const MUTE_KEY = 'ridonculous-stadium-mode-muted';
const VOLUME_KEY = 'ridonculous-stadium-mode-volume';
const COMBO_WINDOW_MS = 90 * 1000;
// Completing or deleting the running task also fires currentTaskChange; wait for both before commenting.
const SETTLE_MS = 300;
// How long a completed or deleted task counts as "just left the pitch" for that check.
const EXIT_WINDOW_MS = 1000;

const LINES = {
  // Titles stand alone as "{title}!" sentences, so a goal reuses the title clip the kick off made.
  goal: [
    'GOAL! {title}! The crowd goes wild!',
    'It is in the back of the net! {title}! Done!',
    'What a finish! {title}! History!',
    'GOAL! Absolutely clinical! {title}!',
    'Top corner! {title}! The keeper had no chance!',
    'They have done it! {title}! Unbelievable scenes!',
  ],
  // Announcer lines: each "..." is a dramatic pause in most speech engines.
  kickoff: [
    'Ladies and gentlemen... now taking the field... {title}!',
    'Please welcome... to the pitch... {title}!',
    'And now... the moment you have all been waiting for... {title}!',
  ],
  halftime: ['Ladies and gentlemen... it is half time.', 'The referee blows... for a break.'],
  // The same task again after a break.
  secondHalf: ['And we are back... for the second half... {title}!', 'The players return... to the pitch... {title}!'],
  // Titles stand alone as "{title}!", the same clip the kick off made, so the neural voice has it cached.
  substitution: ['Substitution... Coming off... {from}!... Coming on... {to}!'],
  postponed: [
    'Ooooh! {title}! Rescheduled! The fans are not happy.',
    'The fixture is moved! {title}! Another day, then.',
    'The fourth official shows... {days} of added time! {title}!',
  ],
  transfer: ['Shock transfer! {title}! Off to a new club!'],
  disallowed: ['Hold on. VAR check. The goal is disallowed! {title}! Back on!'],
  redCard: ['Red card! {title}! Sent off!', 'Straight red! {title}! Off the pitch!'],
  redCards: ['Mass red cards! {count} tasks sent off!'],
  fullTime: ['Ladies and gentlemen... that is full time! {goals}!'],
  goalless: ['Ladies and gentlemen... full time. A goalless draw. The fans want their money back.'],
};

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Shortens a task title so the announcer does not read an essay aloud. */
const shortTitle = (task) => {
  const title = String((task && task.title) || 'that task').trim();
  return title.length > 60 ? `${title.slice(0, 57)}...` : title;
};

/** The minute on the scoreboard is the time a task took. Long ones go into stoppage time: 125 minutes are 90+35'. */
const minuteOf = (task) => {
  const minutes = Math.ceil((task.timeSpent || 0) / 60000);
  return minutes > 90 ? `90+${minutes - 90}'` : minutes ? `${minutes}'` : '';
};

const pick = (list, vars) =>
  list[Math.floor(Math.random() * list.length)].replace(/\{(\w+)\}/g, (_, key) => vars[key]);

const comboLine = (combo) => {
  if (combo === 2) return 'That is a double!';
  if (combo === 3) return 'HAT TRICK!';
  return combo > 3 ? `${combo} in a row! Somebody stop this player!` : '';
};

const paceLine = (task) => {
  if (!task.timeEstimate || !task.timeSpent) return '';
  if (task.timeSpent < task.timeEstimate * 0.8) return 'And well ahead of schedule!';
  return task.timeSpent > task.timeEstimate * 1.5 ? 'Deep into extra time, but it counts!' : '';
};

// One voice on air: a slow, deep stadium announcer.
const VOICE = { rate: 0.85, pitch: 0.75 };

/**
 * Decides how the stadium reacts to one event. Pure apart from Math.random line choice.
 * `cues` play at once; `outro` cues play when the spoken line ends.
 * @returns {{ cues: string[], outro: string[], line: string, state: object }}
 */
const react = (event, state, now) => {
  const vars = { title: shortTitle(event.task), days: plural(event.days, 'day') };
  switch (event.type) {
    case 'goal': {
      const combo = now - state.lastGoalAt <= COMBO_WINDOW_MS ? state.combo + 1 : 1;
      const line = [pick(LINES.goal, vars), comboLine(combo), paceLine(event.task)].filter(Boolean).join(' ');
      const next = { ...state, combo, lastGoalAt: now, lastExit: { ids: [event.task.id], at: now } };
      return { cues: ['cheer'], outro: combo > 1 ? ['airhorn'] : [], line, state: next };
    }
    case 'kickoff':
      return { cues: ['whistle', 'murmur'], outro: ['organ'], line: pick(LINES.kickoff, vars), state };
    case 'secondHalf':
      return { cues: ['whistle', 'murmur'], outro: ['organ'], line: pick(LINES.secondHalf, vars), state };
    case 'halftime':
      return { cues: ['whistle', 'murmur'], outro: [], line: pick(LINES.halftime, vars), state: { ...state, paused: event.task.id } };
    case 'substitution': {
      const line = pick(LINES.substitution, { from: shortTitle(event.from), to: shortTitle(event.task) });
      return { cues: ['whistle', 'murmur'], outro: [], line, state };
    }
    case 'postponed':
      return { cues: ['ooh'], outro: [], line: pick(LINES.postponed, vars), state };
    case 'transfer':
      return { cues: ['ooh'], outro: [], line: pick(LINES.transfer, vars), state };
    case 'disallowed':
      return { cues: ['boo'], outro: [], line: pick(LINES.disallowed, vars), state: { ...state, combo: 0 } };
    case 'redCard': {
      const count = event.ids.length;
      const line = pick(count > 1 ? LINES.redCards : LINES.redCard, { ...vars, count });
      return { cues: ['boo'], outro: [], line, state: { ...state, lastExit: { ids: event.ids, at: now } } };
    }
    case 'fullTime': {
      const count = event.scorers.length;
      const line = pick(count ? LINES.fullTime : LINES.goalless, { goals: `${plural(count, 'goal')}${event.isToday ? ' today' : ''}` });
      return { cues: ['finalWhistle', 'murmur'], outro: [count ? 'cheer' : 'boo'], line, state: { ...state, combo: 0 } };
    }
    default:
      return { cues: [], outro: [], line: '', state };
  }
};

// ---------- Sound: every cue is generated, no audio files ----------

let ctx = null;
// The way out: the volume, then a limiter, because a cheer, an air horn and the announcer together would clip.
let master = null;
// The echo of a big place. The arena is a way out that also sends a part there.
let hall = null;
let arena = null;
const savedVolume = Number(window.localStorage.getItem(VOLUME_KEY) || 100);
let volume = savedVolume >= 0 && savedVolume <= 100 ? savedVolume / 100 : 1;
// Squared, because that is how even steps of a slider sound even.
const loudness = () => volume ** 2;
const setLoudness = () => master && master.gain.setTargetAtTime(muted ? 0 : loudness() / 2, ctx.currentTime, 0.02);

const between = (low, high) => low + Math.random() * (high - low);

/** Creates a node, sets it up (numbers are audio parameters) and connects it: make(ctx, 'Gain', { gain: 0.5 }, master). */
const make = (ac, kind, settings, ...targets) => {
  const node = ac[`create${kind}`]();
  for (const [key, value] of Object.entries(settings)) {
    if (typeof value === 'number') node[key].value = value;
    else node[key] = value;
  }
  for (const target of targets) node.connect(target);
  return node;
};

/** A source that plays from `at` to `end`. */
const play = (ac, kind, settings, at, end, ...targets) => {
  const source = make(ac, kind, settings, ...targets);
  source.start(at);
  source.stop(end);
  return source;
};

/** A volume that starts at zero and moves through [seconds, level] points. */
const fade = (ac, at, points, ...targets) => {
  const node = make(ac, 'Gain', { gain: 0 }, ...targets);
  node.gain.setValueAtTime(0, at);
  for (const [seconds, level] of points) node.gain.linearRampToValueAtTime(level, at + seconds);
  return node;
};

/** Stereo noise; `level` shapes it along its length (0 to 1). */
const noise = (ac, seconds, level = () => 1) => {
  const buffer = ac.createBuffer(2, Math.ceil(ac.sampleRate * seconds), ac.sampleRate);
  for (const channel of [0, 1]) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < data.length; i++) data[i] = between(-1, 1) * level(i / data.length);
  }
  return buffer;
};

const audio = () => {
  if (!ctx) {
    ctx = new window.AudioContext();
    master = make(ctx, 'Gain', { gain: loudness() / 2 }, make(ctx, 'DynamicsCompressor', { threshold: -8, ratio: 12, attack: 0.003, release: 0.2 }, ctx.destination));
    hall = make(ctx, 'Convolver', { buffer: noise(ctx, 2.6, (x) => (1 - x) ** 3.5) }, make(ctx, 'BiquadFilter', { type: 'lowpass', frequency: 3000 }, master));
    arena = make(ctx, 'Gain', { gain: 1 }, master, make(ctx, 'Gain', { gain: 0.45 }, hall));
  }
  // Contexts start suspended until the page has had a user gesture; task events follow one.
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
};

// Vowels as the resonances of a mouth, in Hz. Four filters in a row make them, like in the classic speech synthesizers.
const VOWELS = { ee: [310, 2250, 2950], eh: [620, 1850, 2600], ah: [880, 1400, 2700], oh: [520, 900, 2600], oo: [340, 750, 2400], uh: [620, 1200, 2500] };

// What people shout ("ee-ah" is a "yeah"), how high (Hz), how long and with which breaks (seconds), how the pitch of a
// shout moves (start, highest, lowest end), and how the crowd swells ([part of the time, level] points). The higher `near`, the
// more a few people close by stand out.
const CROWDS = {
  murmur: { level: 0.115, near: 1.7, seconds: 5, says: ['oh-eh', 'ah-oo', 'ee-ah', 'eh', 'uh-ee', 'oo-ah'], pitch: [115, 320], shout: [0.23, 0.68], pause: [0.14, 0.76], arc: [0.93, 1.23, 0.74], glide: 0.08, swell: [[0, 0], [0.2, 1], [0.75, 1], [1, 0]], deep: 360, bright: 33, hoarse: 540, resonance: 14, breathy: 0.43 },
  cheer: { level: 0.55, seconds: 3.8, says: ['ee-ah', 'ee-eh', 'ah', 'oo'], pitch: [240, 460], shout: [0.28, 0.9], pause: [0.08, 0.6], arc: [0.8, 1.15, 0.85], swell: [[0, 0.3], [0.08, 1], [0.5, 0.8], [1, 0]], deep: 400, bright: 31, clapping: 3.2 },
  ooh: { level: 0.7, seconds: 2.2, says: ['oh-oo'], pitch: [150, 270], shout: [1.2, 1.9], pause: [0.5, 0.9], arc: [0.85, 1.2, 0.6], glide: 1, swell: [[0, 0], [0.12, 1], [0.5, 0.85], [1, 0]], deep: 200, bright: 14 },
  boo: { level: 0.5, near: 1.6, seconds: 3.2, says: ['uh-oo'], pitch: [93, 383], shout: [0.86, 2], pause: [0.16, 0.44], arc: [0.92, 1.12, 0.76], glide: 0.54, swell: [[0, 0.2], [0.25, 1], [0.7, 0.9], [1, 0]], deep: 355, bright: 18, hoarse: 1090, resonance: 14, breathy: 0.31, heads: [0.94, 1.47] },
  charge: { level: 0.4, seconds: 1, says: ['ah'], pitch: [160, 300], shout: [0.6, 0.8], pause: [2, 3], arc: [0.9, 1.1, 0.7], swell: [[0, 0.6], [0.1, 1], [0.6, 0.9], [1, 0]], deep: 250, bright: 24 },
};
const PEOPLE = 40;

/** The height of a line through [x, y] points. */
const along = (points, x) => {
  const next = Math.max(1, points.findIndex(([end]) => end >= x));
  const [[x0, y0], [x1, y1]] = [points[next - 1], points[next]];
  return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
};

/** Applause: everyone claps in their own rhythm, with one of 24 pairs of hands. */
const applause = (ac, seconds) => {
  const rate = ac.sampleRate;
  const buffer = ac.createBuffer(2, Math.ceil(rate * seconds), rate);
  const sides = [buffer.getChannelData(0), buffer.getChannelData(1)];
  const smooth = (frequency) => 1 - Math.exp((-2 * Math.PI * frequency) / rate);
  // A clap is a burst of noise that dies within milliseconds; bigger hands sound darker.
  const hands = Array.from({ length: 24 }, () => {
    const [high, low, stay] = [smooth(between(2400, 4800)), smooth(between(390, 770)), Math.exp(-1 / (rate * between(0.004, 0.012)))];
    let [loud, a, b, c] = [1, 0, 0, 0];
    return Float32Array.from({ length: Math.floor(rate * 0.045) }, () => {
      a += high * (between(-1, 1) * loud - a);
      b += high * (a - b);
      c += low * (b - c);
      loud *= stay;
      return b - c;
    });
  });
  for (let person = 0; person < 280; person++) {
    const [clap, beat, near, side] = [hands[person % 24], between(0.2, 0.34), between(0.15, 1), between(0.2, 0.8)];
    for (let at = Math.random() * beat * 3; at < seconds - 0.05; at += beat * between(0.9, 1.1)) {
      const [start, loud] = [Math.floor(at * rate), near * between(0.6, 1) * along([[0, 0], [0.2, 1], [0.6, 0.85], [1, 0]], at / seconds)];
      for (let i = 0; i < clap.length; i++) {
        sides[0][start + i] += clap[i] * loud * side;
        sides[1][start + i] += clap[i] * loud * (1 - side);
      }
    }
  }
  return buffer;
};

/**
 * Records a crowd: people who shout with their own voice, mouth and breath, some of them close by, and applause.
 * It takes hundreds of oscillators, so it is recorded ahead of time and off the main thread.
 */
const record = ({ level, seconds, says, pitch, shout, pause, arc, swell, deep, bright, near = 3, glide = 0.18, hoarse = 700, resonance = 12, breathy = 0.2, heads = [0.9, 1.25], clapping = 0 }) => {
  const ac = new window.OfflineAudioContext(2, 32000 * seconds, 32000);
  const out = make(ac, 'Gain', { gain: level }, ac.destination);
  // Shouting is much brighter than what the filters of a mouth leave over.
  const stand = make(ac, 'BiquadFilter', { type: 'highshelf', frequency: 1700, gain: bright }, make(ac, 'BiquadFilter', { type: 'highpass', frequency: deep }, out));
  const hiss = noise(ac, 2);
  const loop = (offset, target) => make(ac, 'BufferSource', { buffer: hiss, loop: true }, target).start(0, offset);
  const breath = make(ac, 'Gain', { gain: breathy });
  loop(0.3, breath);
  // A fast random wobble of the pitch makes a voice hoarse.
  const rough = [0, 0.7, 1.4].map((offset) => {
    const wobble = make(ac, 'Gain', { gain: hoarse });
    loop(offset, make(ac, 'BiquadFilter', { type: 'lowpass', frequency: 90 }, wobble));
    return wobble;
  });
  for (let person = 0; person < PEOPLE; person++) {
    const isHigh = person % 5 > 2;
    const head = between(...heads) * (isHigh ? 1.12 : 1);
    const voice = between(...pitch) * (isHigh ? 1.8 : 1);
    const closeness = between(0.2, 1) ** near / Math.sqrt(PEOPLE);
    let mouth = make(ac, 'StereoPanner', { pan: between(-0.9, 0.9) }, stand);
    const formants = [1, 2, 3, 4].map(() => (mouth = make(ac, 'BiquadFilter', { type: 'lowpass', frequency: 3700 * head, Q: resonance }, mouth)));
    for (let at = Math.random() ** 1.5 * 0.4; at < seconds - 0.15; ) {
      const long = Math.min(between(...shout), seconds - at);
      const loud = closeness * between(0.6, 1) * along(swell, Math.min(1, (at + long * 0.3) / seconds));
      const throat = fade(ac, at, [[Math.min(0.1, long * 0.25), loud], [long * 0.6, loud * 0.8], [long, 0]], mouth);
      breath.connect(throat);
      const [from, to = from] = says[Math.floor(Math.random() * says.length)].split('-');
      const moved = at + Math.min(long, glide * between(0.7, 1.4));
      VOWELS[from].forEach((frequency, i) => {
        formants[i].frequency.setValueAtTime(frequency * head, at);
        formants[i].frequency.linearRampToValueAtTime(VOWELS[to][i] * head, moved);
      });
      const note = voice * between(0.88, 1.12);
      const line = [[0, arc[0]], [between(0.15, 0.4), between(1, arc[1])], [1, between(arc[2], 1)]];
      const cords = play(ac, 'Oscillator', { type: 'sawtooth' }, at, at + long, throat);
      cords.frequency.setValueCurveAtTime(Float32Array.from({ length: 12 }, (_, i) => note * along(line, i / 11) * between(0.985, 1.015)), at, long);
      rough[person % 3].connect(cords.detune);
      at += long + between(...pause);
    }
  }
  if (clapping) make(ac, 'BufferSource', { buffer: applause(ac, seconds) }, make(ac, 'Gain', { gain: clapping }, out)).start();
  return ac.startRendering();
};

const recordings = {};
const recordingOf = (name) => (recordings[name] ??= record(CROWDS[name]));
/** Records every crowd before it is needed, one after the other. */
const gatherCrowds = async () => {
  for (const name of Object.keys(CROWDS)) if (!muted && !unloaded) await recordingOf(name);
};

/** Plays a crowd's recording, and afterwards makes a new one, so no two cheers are the same. */
const crowd = async (name, at = 0) => {
  audio();
  const buffer = await recordingOf(name);
  if (muted || unloaded) return;
  const source = make(ctx, 'BufferSource', { buffer, playbackRate: between(0.95, 1.05) }, arena);
  source.start(Math.max(at, ctx.currentTime));
  const played = recordings[name];
  source.onended = () => {
    if (recordings[name] === played && !unloaded) recordings[name] = record(CROWDS[name]);
  };
};

/** A referee's whistle: the pea inside chops the tone and bends it, with a good deal of breath around it. */
const whistle = (blasts) => {
  const ac = audio();
  const hiss = noise(ac, 1);
  const tone = 2900;
  let at = ac.currentTime;
  for (const length of blasts) {
    const end = at + length + 0.09;
    const pea = make(ac, 'Gain', { gain: 0.55 }, fade(ac, at, [[0.025, 0.4], [length, 0.36], [length + 0.08, 0]], arena));
    const bend = make(ac, 'Gain', { gain: 70 });
    play(ac, 'Oscillator', { type: 'triangle', frequency: 34 }, at, end, bend, make(ac, 'Gain', { gain: 0.45 }, pea.gain));
    for (const [ratio, level] of [[1, 0.6], [1.035, 0.35], [2, 0.08], [3, 0.03]]) {
      const { frequency } = play(ac, 'Oscillator', { type: 'sine' }, at, end, make(ac, 'Gain', { gain: level }, pea));
      bend.connect(frequency);
      frequency.setValueAtTime(tone * ratio * 0.86, at);
      frequency.linearRampToValueAtTime(tone * ratio, at + 0.05);
      frequency.setValueAtTime(tone * ratio, at + length);
      frequency.linearRampToValueAtTime(tone * ratio * 0.88, end);
    }
    for (const [frequency, Q, level] of [[tone, 7, 0.8], [tone * 1.6, 1.5, 0.18]]) {
      play(ac, 'BufferSource', { buffer: hiss, loop: true }, at, end, make(ac, 'BiquadFilter', { type: 'bandpass', frequency, Q }, make(ac, 'Gain', { gain: level }, pea)));
    }
    at = end + 0.06;
  }
};

/** Plays [frequency, beats] notes one after the other and returns when they end. */
const tune = (notes, step, note) => {
  let at = ctx.currentTime;
  for (const [frequency, beats] of notes) {
    note(frequency, at, beats * step);
    at += beats * step;
  }
  return at;
};

/** The traditional "Charge!" call on a drawbar organ with a rotating speaker. The crowd knows what comes next. */
const organ = () => {
  const ac = audio();
  const drawbars = [0, 0.8, 1, 0.7, 0.6, 0, 0.45, 0, 0.35, 0, 0.12, 0, 0.1];
  const pipes = ac.createPeriodicWave(new Float32Array(drawbars.length), new Float32Array(drawbars));
  const speaker = make(ac, 'Gain', { gain: 0.8 }, make(ac, 'BiquadFilter', { type: 'lowpass', frequency: 5200 }, arena));
  const vibrato = make(ac, 'Gain', { gain: 9 });
  play(ac, 'Oscillator', { type: 'sine', frequency: 6.8 }, ac.currentTime, ac.currentTime + 3, vibrato, make(ac, 'Gain', { gain: 0.2 }, speaker.gain));
  const end = tune([[392, 1], [523, 1], [659, 1], [784, 2], [659, 1], [784, 3]], 0.16, (frequency, at, long) => {
    // The first drawbar is an octave below the note, so these are an octave apart.
    for (const lowest of [frequency / 2, frequency / 4]) {
      const key = make(ac, 'Oscillator', { frequency: lowest }, fade(ac, at, [[0.008, 0.2], [long * 0.9, 0.2], [long * 0.9 + 0.05, 0]], speaker));
      key.setPeriodicWave(pipes);
      vibrato.connect(key.detune);
      key.start(at);
      key.stop(at + long + 0.1);
    }
  });
  return crowd('charge', end);
};

const airhorn = () => {
  const ac = audio();
  const bell = make(ac, 'BiquadFilter', { type: 'peaking', frequency: 1500, Q: 0.8, gain: 9 }, make(ac, 'BiquadFilter', { type: 'highpass', frequency: 350 }, make(ac, 'Gain', { gain: 0.16 }, arena)));
  const reed = make(ac, 'WaveShaper', { curve: Float32Array.from({ length: 512 }, (_, i) => Math.tanh(2.5 * (i / 255.5 - 1))) }, bell);
  tune([[440, 1], [440, 1], [440, 4]], 0.19, (pitch, at, beat) => {
    const long = beat * 0.86;
    const blast = fade(ac, at, [[0.012, 0.5], [long - 0.03, 0.5], [long + 0.03, 0]], reed);
    for (const ratio of [0.5, 1, 1.007, 1.26]) {
      // Bwaaap: the pressure builds up and drops again.
      const { frequency } = play(ac, 'Oscillator', { type: 'sawtooth' }, at, at + long + 0.05, blast);
      frequency.setValueCurveAtTime(Float32Array.from([0.82, 0.97, 1, 1, 1, 1, 1, 0.99, 0.9], (bent) => bent * pitch * ratio), at, long + 0.04);
    }
  });
};

const CUES = {
  whistle: () => whistle([0.5]),
  finalWhistle: () => whistle([0.35, 0.35, 1.1]),
  cheer: () => crowd('cheer'),
  boo: () => crowd('boo'),
  ooh: () => crowd('ooh'),
  // A quiet crowd under the announcer, so the voice sounds like it is in a stadium.
  murmur: () => crowd('murmur'),
  organ,
  airhorn,
};

let warnedNoVoice = false;
let unloaded = false;
// Bumped on every cancel(): Chrome fires onend for cut-off lines too, and their outro must not play.
let generation = 0;
let muted = window.localStorage.getItem(MUTE_KEY) === 'true';

const playCues = (names) => {
  if (muted || unloaded) return;
  const cue = async (name) => CUES[name]();
  for (const name of names) cue(name).catch((error) => console.error(`[stadium-mode] ${name} failed`, error));
};

/** Cuts off whatever is being said: system speech, the PA, and pending outro cues. */
const interrupt = () => {
  generation++;
  if (window.speechSynthesis) window.speechSynthesis.cancel();
  for (const source of playing) source.stop();
  playing.clear();
};

// ---------- Neural voice (opt-in): Kokoro TTS in a worker, played through a stadium PA ----------

const NEURAL_KEY = 'ridonculous-stadium-mode-neural-voice';
// Pinned, so the code running inside the app can't change under us.
const KOKORO_URL = 'https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js';
// Michael booms over the stadium PA.
const NEURAL = { voice: 'am_michael', speed: 1.25, pauseS: 0.2 };
const CLIP_CACHE = 'ridonculous-stadium-mode-clips';
// Inference blocks for seconds per phrase, so it runs in a worker to keep the app responsive.
// Jobs are chained because the ONNX session can't run two at once.
const WORKER_CODE = `
import { KokoroTTS } from '${KOKORO_URL}';
const tts = KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8', device: 'wasm' });
tts.then(() => postMessage({ ready: true }), (error) => postMessage({ failed: String(error) }));
let queue = Promise.resolve();
onmessage = ({ data: { id, text, voice, speed } }) => {
  queue = queue.then(async () => {
    try {
      const { audio, sampling_rate } = await (await tts).generate(text, { voice, speed });
      postMessage({ id, audio, rate: sampling_rate }, [audio.buffer]);
    } catch (error) {
      postMessage({ id, error: String(error) });
    }
  });
};
`;

// A phrase per "..." pause or sentence, so cached parts play while a task title is still generated.
// Parts without a letter or digit (the "!" after a title truncated to "...") have nothing to say.
const phrasesOf = (line) => line.split(/\.\.\.|(?<=[!?.])\s+/).map((part) => part.trim()).filter((part) => /[\p{L}\p{N}]/u.test(part));
const fixedPhrases = (lines) => new Set(lines.flatMap(phrasesOf).filter((part) => !part.includes('{')));
// Phrases without a task title; substitution first, it's the line most likely to stall.
const FIXED_PHRASES = fixedPhrases([...LINES.substitution, ...Object.values(LINES).flat(), '1 day of added time!',
  comboLine(2), comboLine(3), comboLine(4), paceLine({ timeEstimate: 10, timeSpent: 1 }), paceLine({ timeEstimate: 1, timeSpent: 10 })]);

let worker = null;
let neuralReady = false;
let nextJob = 0;
// Jobs wait here and go to the worker one at a time, most urgent first. In arrival order, a new title
// waited behind warm-up phrases, prepared titles and the jobs of a line that was just cut off.
const queued = [];
const jobs = new Map();
// Lower than any line's priority (see announce).
const BACKGROUND = -1;
// shortcut: unbounded phrase cache; intros and titles repeat all day. An LRU if memory ever matters.
const clips = new Map();
const playing = new Set();
let pa = null;
// The neural line currently playing; a queued line waits for it.
let onAir = Promise.resolve();

const stopNeural = () => {
  if (worker) worker.terminate();
  worker = null;
  neuralReady = false;
  for (const job of [...queued, ...jobs.values()]) job.reject(new Error('Neural voice stopped'));
  queued.length = 0;
  jobs.clear();
  clips.clear();
};

const loadNeural = (notify) => {
  if (worker) return;
  worker = new window.Worker(window.URL.createObjectURL(new window.Blob([WORKER_CODE], { type: 'text/javascript' })), { type: 'module' });
  const fail = (reason) => {
    console.error('[stadium-mode] neural voices failed to load', reason);
    stopNeural();
    // Stay on the system voice, as the snack says, instead of failing again on every start.
    // Offline it is worth another try next time.
    if (window.navigator.onLine) window.localStorage.setItem(NEURAL_KEY, 'false');
    PluginAPI.showSnack({ msg: 'Stadium Mode: the neural voice could not be loaded, using the system voice.', type: 'ERROR' });
  };
  worker.onerror = (event) => fail(event.message);
  worker.onmessage = ({ data }) => {
    if (data.ready) {
      neuralReady = true;
      warmUp();
      if (notify) PluginAPI.showSnack({ msg: 'Michael is ready!', type: 'SUCCESS', ico: 'record_voice_over' });
    } else if (data.failed) fail(data.failed);
    else {
      const job = jobs.get(data.id);
      jobs.delete(data.id);
      if (job) data.error ? job.reject(new Error(data.error)) : job.resolve(data);
      sendNextJob();
    }
  };
};

// Highest priority first; the first one queued wins a tie, so a line's phrases go in order.
const sendNextJob = () => {
  if (!worker || jobs.size || !queued.length) return;
  const job = queued.reduce((best, next) => (next.want.priority > best.want.priority ? next : best));
  queued.splice(queued.indexOf(job), 1);
  jobs.set(job.id, job);
  worker.postMessage({ id: job.id, text: job.text, voice: NEURAL.voice, speed: NEURAL.speed });
};

// `want` is shared with the phrase's clip, so a line that needs a queued phrase can raise its priority.
const generate = (text, want) => new Promise((resolve, reject) => {
  queued.push({ id: nextJob++, text, want, resolve, reject });
  sendNextJob();
});

// Fixed phrases survive reloads in Cache Storage, so the warm-up runs once. Task titles stay in memory only,
// so none end up on disk. The key includes the voice settings, so changing them regenerates everything.
const stored = async (phrase, want) => {
  const url = `https://stadium-mode.invalid/${NEURAL.voice}/${NEURAL.speed}/${encodeURIComponent(phrase)}`;
  const cache = FIXED_PHRASES.has(phrase) && window.caches
    ? await window.caches.open(CLIP_CACHE).catch((error) => console.warn('[stadium-mode] no clip cache', error))
    : null;
  const hit = cache && await cache.match(url);
  if (hit) return { audio: new Float32Array(await hit.arrayBuffer()), rate: Number(hit.headers.get('x-sample-rate')) };
  const result = await generate(phrase, want);
  if (cache) {
    const response = new window.Response(result.audio, { headers: { 'x-sample-rate': String(result.rate) } });
    await cache.put(url, response).catch((error) => console.warn('[stadium-mode] could not store clip', error));
  }
  return result;
};

/** A phrase's audio, generated once. `priority` decides its place in the queue while it waits for the worker. */
const clip = (ac, phrase, priority = BACKGROUND) => {
  const key = phrase;
  if (!clips.has(key)) {
    const want = { priority };
    const buffer = stored(phrase, want).then(({ audio, rate }) => {
      const result = ac.createBuffer(1, audio.length, rate);
      result.copyToChannel(audio, 0);
      return result;
    });
    buffer.catch(() => clips.delete(key));
    clips.set(key, { buffer, want });
  }
  const entry = clips.get(key);
  entry.want.priority = Math.max(entry.want.priority, priority);
  return entry.buffer;
};

/** The stadium PA: horn-speaker EQ, soft clipping, compression, echoes off the stands, arena reverb. */
const paInput = (ac) => {
  if (pa) return pa;
  const out = make(ac, 'Gain', { gain: 1.2 }, master);
  const comp = make(ac, 'DynamicsCompressor', { threshold: -24, ratio: 6 }, out, make(ac, 'Gain', { gain: 0.26 }, hall));
  // Later echoes come from further away: quieter and duller.
  for (const [delayTime, gain, frequency] of [[0.17, 0.42, 2800], [0.34, 0.28, 2000], [0.55, 0.16, 1400], [0.8, 0.08, 1000]]) {
    comp.connect(make(ac, 'Delay', { delayTime }, make(ac, 'BiquadFilter', { type: 'lowpass', frequency }, make(ac, 'Gain', { gain }, out))));
  }
  const shaper = make(ac, 'WaveShaper', { curve: Float32Array.from({ length: 1024 }, (_, i) => Math.tanh(2.2 * (i / 511.5 - 1)) / Math.tanh(2.2)) }, comp);
  const drive = make(ac, 'Gain', { gain: 1.6 }, shaper);
  const honk = make(ac, 'BiquadFilter', { type: 'peaking', frequency: 1800, gain: 7 }, make(ac, 'BiquadFilter', { type: 'lowpass', frequency: 5200 }, drive));
  pa = make(ac, 'BiquadFilter', { type: 'highpass', frequency: 280 }, honk);
  return pa;
};

// Generating is ~3x slower than speaking, so prepare the fixed phrases in the background.
// Then only task titles are generated live, and a line doesn't stall mid-sentence on first use.
// One phrase at a time, at background priority, so a live line waits behind at most the phrase in progress.
const warmUp = async () => {
  const ac = audio();
  for (const part of FIXED_PHRASES) {
    if (!neuralReady) return;
    await clip(ac, part).catch((error) => console.warn('[stadium-mode] warm-up failed', error));
  }
};

const speechDone = () => new Promise((resolve) => {
  const check = () => (window.speechSynthesis && window.speechSynthesis.speaking ? setTimeout(check, 200) : resolve());
  check();
});

/**
 * Plays a line phrase by phrase, so cached phrases already play while a task title is generated.
 * Resolves when the line has finished or was cut off. `after` is a line to wait for (kick off after a goal).
 */
const announce = async ({ line, outro }, after) => {
  const current = generation;
  const ac = audio();
  // The newest line first, in line order; a line that was cut off falls behind it.
  const parts = phrasesOf(line).map((part, index) => clip(ac, part, current - index / 100));
  if (after) await Promise.all([after, speechDone()]);
  let at = 0;
  let last = null;
  try {
    for (const part of parts) {
      const buffer = await part;
      if (current !== generation || unloaded || muted) {
        console.info('[stadium-mode] announcer line cut off by a newer event:', line);
        return;
      }
      const source = ac.createBufferSource();
      source.buffer = buffer;
      source.connect(paInput(ac));
      at = Math.max(at, ac.currentTime);
      source.start(at);
      source.onended = () => playing.delete(source);
      playing.add(source);
      at += buffer.duration + NEURAL.pauseS;
      last = source;
    }
  } catch (error) {
    console.error('[stadium-mode] announcer voice failed', error);
  }
  if (!last) {
    if (current === generation && !unloaded) playCues(outro);
    return;
  }
  // An interrupted line's source is stopped, which also fires onended.
  await new Promise((resolve) => {
    last.onended = () => {
      playing.delete(last);
      if (current === generation) playCues(outro);
      resolve();
    };
  });
};

/** The lines are English, so an English voice reads them: best one on this device, and then a deep one. */
const announcerVoice = () => {
  const rank = (voice) => (voice.localService ? 2 : 0) + (/\b(alex|daniel|david|guy|mark|male)\b/i.test(voice.name) ? 1 : 0);
  return window.speechSynthesis.getVoices().filter((voice) => /^en/i.test(voice.lang)).sort((a, b) => rank(b) - rank(a))[0];
};

const utter = (text, level) => {
  const voice = announcerVoice();
  return Object.assign(new window.SpeechSynthesisUtterance(text), VOICE, { volume: level * loudness() }, voice && { voice, lang: voice.lang });
};

/** Speaks a reaction's line, then plays its outro cues when the line ends. */
const say = ({ line, outro }, queue) => {
  // Newest call wins; a backlog of stale commentary is worse than a cut-off sentence.
  // shortcut: cancel() clears all speech in the renderer, also other plugins' (e.g. Voice Reminder)
  if (!queue) interrupt();
  if (neuralReady && line) {
    onAir = announce({ line, outro }, queue && onAir);
    return;
  }
  const synth = window.speechSynthesis;
  const hasVoice = synth && synth.getVoices().length > 0;
  // Linux Chromium/Electron has no voices unless started with --enable-speech-dispatcher; say so once.
  if (synth && !hasVoice && !warnedNoVoice) {
    warnedNoVoice = true;
    PluginAPI.showSnack({ msg: 'Stadium Mode: no speech voice found, so the announcer is silent. See the plugin README.', type: 'WARNING' });
  }
  if (!hasVoice || !line) {
    playCues(outro);
    return;
  }
  const current = generation;
  const main = utter(line, 1);
  main.onend = () => current === generation && playCues(outro);
  synth.speak(main);
  // Speech can't be routed through Web Audio for real reverb, so fake the PA echo off the stands.
  const lastWord = (line.match(/([\p{L}\p{N}']+)[^\p{L}\p{N}]*$/u) || [])[1];
  if (lastWord) [0.45, 0.2].forEach((level) => synth.speak(utter(lastWord, level)));
};

// ---------- Big screen: animations over the app, drawn in code ----------
// The plugin API has no overlay, so this adds one element to the app page directly. That is unofficial
// and may break with an app update. It never takes clicks and is removed on unload.
const SCREEN_MS = 2800;
// Long enough to read the scorers.
const FULL_TIME_MS = 6000;
const SCORERS_SHOWN = 6;
const CONFETTI_COLORS = ['#ffd600', '#ff1744', '#00e676', '#2979ff', '#ffffff'];
const SCREEN_CSS = `
.stm-overlay { position: fixed; inset: 0; z-index: 100000; pointer-events: none; display: grid; place-items: center; overflow: hidden;
  font-family: Impact, Haettenschweiler, 'Arial Black', var(--font-primary-stack, sans-serif); font-weight: 900; font-synthesis: none;
  line-height: 1.15; text-transform: uppercase; text-align: center; color: #fff; }
.stm-overlay .stm-scene { grid-area: 1 / 1; display: flex; flex-direction: column; align-items: center; box-sizing: border-box; max-width: 100vw;
  animation: stm-fade var(--stay) both; }
.stm-overlay .stm-small { font-size: clamp(14px, 2.4vw, 22px); letter-spacing: 0.25em; color: #ffd600; }
.stm-overlay .stm-big { font-size: clamp(28px, 6vw, 56px); max-width: 90vw; overflow-wrap: anywhere; }
.stm-overlay .stm-minute { margin-left: 0.6em; white-space: nowrap; color: #ffd600; }

.stm-overlay .stm-kickoff { position: relative; width: 100vw; padding: 22px 0; overflow: hidden; border-block: 5px solid #fff; box-shadow: 0 0 40px #0009;
  background: repeating-linear-gradient(90deg, #0b5a29 0 90px, #0d6930 90px 180px); }
/* As wide as the ball's way, so the ball uncovers the letters it passes. */
.stm-overlay .stm-kickoff .stm-big { width: 100%; max-width: none; padding: 0 5vw; box-sizing: border-box; animation: stm-reveal 1.3s 0.2s linear both; }
.stm-overlay .stm-ball svg { display: block; width: 100%; height: 100%; }
.stm-overlay .stm-kickoff .stm-ball { position: absolute; bottom: 14px; left: 0; width: 64px; height: 64px; animation: stm-roll 1.3s 0.2s linear both; }
.stm-overlay .stm-kickoff .stm-ball svg { animation: stm-spin 0.65s linear 3; }

.stm-overlay .stm-board { max-width: calc(100vw - 24px); padding: 16px clamp(16px, 4vw, 40px); background: #0d0f12; border: 6px solid #2f3338; border-radius: 10px; box-shadow: 0 0 40px #000;
  font-family: 'Courier New', monospace; font-weight: bold; animation: stm-pop 0.5s both, stm-fade var(--stay) both; }
.stm-overlay .stm-board .stm-big, .stm-overlay .stm-digits { color: #ffd600; text-shadow: 0 0 12px #ffd600; }
.stm-overlay .stm-digits { font-size: clamp(72px, 14vw, 130px); line-height: 1; }
.stm-overlay .stm-off, .stm-overlay .stm-on, .stm-overlay .stm-line { font-size: clamp(20px, 4.4vw, 40px); max-width: 80vw; overflow-wrap: anywhere; }
.stm-overlay .stm-off { color: #ff4a26; text-shadow: 0 0 12px #ff3d00; }
.stm-overlay .stm-on { color: #00e676; text-shadow: 0 0 12px #00e676; animation: stm-blink 0.4s 0.6s steps(1) 3 both; }
.stm-overlay .stm-line { font-size: clamp(16px, 2.8vw, 24px); }
.stm-overlay .stm-scorers { display: grid; grid-template-columns: minmax(0, auto) auto; gap: 4px 20px; margin-top: 12px; font-size: clamp(14px, 2.2vw, 20px); text-align: left; }
.stm-overlay .stm-scorers > * { max-width: min(60vw, 560px); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.stm-overlay .stm-scorers .stm-minute { margin: 0; text-align: right; }

.stm-overlay .stm-goal-text { display: flex; align-items: center; font-size: min(200px, 27vw); line-height: 1; color: #ffd600; -webkit-text-stroke: 0.07em #000; paint-order: stroke fill;
  text-shadow: 0 0.05em 0 #000; animation: stm-pop 0.6s cubic-bezier(0.2, 2, 0.4, 1) both; }
.stm-overlay .stm-goal-text .stm-ball { width: 0.78em; height: 0.78em; margin: 0 0.03em; animation: stm-drop 0.7s 0.15s both; }
.stm-overlay .stm-goal-text .stm-ball svg { animation: stm-spin 0.9s linear 2; }
.stm-overlay .stm-scorer { padding: 8px 28px; max-width: 86vw; box-sizing: border-box; background: #0d0f12; border-bottom: 5px solid #ffd600; font-size: clamp(18px, 3.4vw, 32px); overflow-wrap: anywhere;
  animation: stm-pop 0.35s 0.5s both; }
.stm-overlay .stm-stamp { position: relative; margin-top: 14px; padding: 2px 24px; background: #d50000; border: 5px solid #fff; border-radius: 8px; font-size: clamp(30px, 6.5vw, 56px);
  transform: rotate(-6deg); animation: stm-stamp 0.4s 0.8s both; }
.stm-overlay .stm-confetti { position: absolute; top: -20px; width: 10px; height: 16px; animation: stm-fall 2.6s linear both; }

.stm-overlay .stm-transfer { align-self: end; flex-direction: row; width: 100vw; margin-bottom: 72px; background: #ffd600; color: #111; box-shadow: 0 0 40px #0009; animation: stm-slide 0.5s ease-out both, stm-fade var(--stay) both; }
.stm-overlay .stm-breaking { align-self: stretch; display: grid; place-items: center; padding: 14px 24px; background: #111; color: #ffd600; font-size: clamp(16px, 3vw, 28px); }
.stm-overlay .stm-news { padding: 14px 24px; font-size: clamp(16px, 3vw, 28px); text-align: left; overflow-wrap: anywhere; }

.stm-overlay .stm-disallowed { position: relative; overflow: hidden; padding: 24px 64px; background: #000a28; border: 3px solid #2979ff; }
.stm-overlay .stm-scan { position: absolute; left: 0; right: 0; height: 4px; background: #2979ff; box-shadow: 0 0 16px #2979ff; animation: stm-scan 0.6s linear 2 both; }
.stm-overlay .stm-verdict { font-size: clamp(40px, 9vw, 72px); color: #ff3355; animation: stm-pop 0.3s 1.3s both; }

.stm-overlay .stm-redCard { align-self: end; }
.stm-overlay .stm-redCard .stm-scorer { position: relative; margin-bottom: 24px; }
.stm-overlay .stm-hand { position: relative; width: 200px; height: 330px; margin-bottom: -20px; transform: rotate(8deg); filter: drop-shadow(0 0 24px #000a); animation: stm-rise 0.6s ease-out both; }
.stm-overlay .stm-hand svg { width: 100%; height: 100%; }
.stm-overlay .stm-count { position: absolute; top: 60px; left: 0; right: 0; font-size: 64px; }

@keyframes stm-fade { from { opacity: 0; } 8%, 85% { opacity: 1; } to { opacity: 0; } }
@keyframes stm-reveal { from { clip-path: inset(0 100% 0 0); } to { clip-path: inset(0); } }
@keyframes stm-roll { from { transform: translateX(-80px); } to { transform: translateX(calc(100vw + 20px)); } }
@keyframes stm-spin { to { transform: rotate(360deg); } }
@keyframes stm-drop { from { transform: translateY(-80vh); } 55% { transform: none; } 75% { transform: translateY(-18%); } to { transform: none; } }
@keyframes stm-slide { from { transform: translateX(100vw); } }
@keyframes stm-pop { from { transform: scale(0); } }
@keyframes stm-blink { 50% { opacity: 0; } }
@keyframes stm-stamp { from { transform: scale(3) rotate(-6deg); opacity: 0; } }
@keyframes stm-fall { to { transform: translate(var(--drift), 110vh) rotate(720deg); } }
@keyframes stm-scan { from { top: 0; } to { top: 100%; } }
@keyframes stm-rise { from { transform: translateY(120%) rotate(8deg); } }
@media (prefers-reduced-motion: reduce) {
  .stm-overlay * { animation: none !important; }
  .stm-overlay .stm-confetti, .stm-overlay .stm-scan, .stm-overlay .stm-kickoff .stm-ball { display: none; }
}`;

/** A point on a circle around the middle of the ball. */
const onBall = (radius, degrees) => [Math.cos, Math.sin].map((part) => (50 + radius * part((degrees * Math.PI) / 180)).toFixed(1)).join(' ');
const CORNERS = [-90, -18, 54, 126, 198];
const BALL = `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="47" fill="#fff" stroke="#000" stroke-width="6"/>
  <path stroke="#000" stroke-width="3" stroke-linejoin="round" d="M${CORNERS.map((at) => onBall(17, at)).join('L')}Z${CORNERS.map((at) =>
    `M${onBall(17, at)}L${onBall(32, at)}M${onBall(39, at + 19)}L${onBall(39, at + 53)}M${[[32, 0], [39, 19], [47, 15], [47, -15], [39, -19]].map(([radius, turn]) => onBall(radius, at + turn)).join('L')}Z`).join('')}"/></svg>`;
const CARD_IN_HAND = `<svg viewBox="0 0 200 330"><rect x="62" y="262" width="76" height="80" rx="8" fill="#16181c" stroke="#fff6" stroke-width="2"/>
  <rect x="58" y="250" width="84" height="18" rx="7" fill="#fff"/><rect x="62" y="182" width="76" height="74" rx="26" fill="#f2b21b"/>
  <rect x="24" y="4" width="152" height="216" rx="14" fill="#d50000" stroke="#ff6b6b" stroke-width="3"/>
  <g fill="#ffcc4d" stroke="#a86f00" stroke-width="2"><rect x="58" y="188" width="20" height="46" rx="10"/><rect x="79" y="184" width="20" height="50" rx="10"/><rect x="100" y="184" width="20" height="50" rx="10"/><rect x="121" y="188" width="20" height="44" rx="10"/></g></svg>`;

let overlay = null;
let scene = null;
let sceneEndsAt = 0;
// A queued event's scene, waiting for the current one to finish.
let waiting = null;
const clearWaiting = () => {
  clearTimeout(waiting);
  timers.delete(waiting);
  waiting = null;
};

/** An element with text and other elements in it. Never innerHTML: task titles must not be parsed as HTML. */
const el = (tag, className, ...children) => {
  const node = window.document.createElement(tag);
  node.className = className;
  node.append(...children);
  return node;
};

/** One of the drawings above. */
const drawing = (className, svg) => Object.assign(el('div', className), { innerHTML: svg });

const minute = (task) => (minuteOf(task) ? [el('span', 'stm-minute', minuteOf(task))] : []);

const confetti = () =>
  Array.from({ length: 40 }, () => {
    const piece = el('i', 'stm-confetti');
    const color = CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)];
    piece.style.cssText = `left: ${Math.random() * 100}vw; background: ${color}; animation-delay: ${Math.random() * 0.6}s; --drift: ${Math.random() * 20 - 10}vw`;
    return piece;
  });

const comboStamp = (combo) => {
  if (combo === 2) return 'Double!';
  if (combo === 3) return 'Hat trick!';
  return combo > 3 ? `${combo} in a row!` : '';
};

const scorersBoard = (scorers) => {
  const shown = scorers.length > SCORERS_SHOWN ? scorers.slice(0, SCORERS_SHOWN - 1) : scorers;
  const rest = scorers.length - shown.length;
  return el('div', 'stm-scorers', ...shown.flatMap((task) => [el('span', '', shortTitle(task)), el('span', 'stm-minute', minuteOf(task))]), ...(rest ? [el('span', '', `and ${rest} more`)] : []));
};

/** What the big screen shows for an event: the look of the scene and its elements. */
const screenParts = (event, { combo }) => {
  const title = event.task && shortTitle(event.task);
  switch (event.type) {
    case 'kickoff':
    case 'secondHalf':
      return ['kickoff', el('div', 'stm-small', event.type === 'kickoff' ? 'Now taking the field' : 'Second half'), el('div', 'stm-big', title), drawing('stm-ball', BALL)];
    case 'substitution':
      return ['board', el('div', 'stm-small', 'Substitution'), el('div', 'stm-off', `▼ ${shortTitle(event.from)}`), el('div', 'stm-on', `▲ ${title}`)];
    case 'halftime': return ['board', el('div', 'stm-big', 'Half time'), el('div', 'stm-line', title, ...minute(event.task))];
    case 'goal': {
      const stamp = comboStamp(combo);
      return ['goal', el('div', 'stm-goal-text', 'G', drawing('stm-ball', BALL), 'al!'), el('div', 'stm-scorer', title, ...minute(event.task)), ...(stamp ? [el('div', 'stm-stamp', stamp)] : []), ...confetti()];
    }
    case 'postponed': return ['board', el('div', 'stm-small', 'Added time'), el('div', 'stm-digits', `+${event.days}`), el('div', 'stm-small', event.days === 1 ? 'day' : 'days'), el('div', 'stm-line', title)];
    case 'transfer': return ['transfer', el('div', 'stm-breaking', 'Breaking'), el('div', 'stm-news', `Shock transfer: ${title}`)];
    case 'disallowed': return ['disallowed', el('div', 'stm-scan'), el('div', 'stm-big', 'VAR check'), el('div', 'stm-line', title), el('div', 'stm-verdict', 'No goal')];
    case 'redCard': {
      const hand = drawing('stm-hand', CARD_IN_HAND);
      if (event.ids.length > 1) hand.append(el('div', 'stm-count', `×${event.ids.length}`));
      return ['redCard', hand, ...(event.task && event.ids.length === 1 ? [el('div', 'stm-scorer', title)] : [])];
    }
    case 'fullTime': return ['board', el('div', 'stm-small', 'Full time'), el('div', 'stm-big', plural(event.scorers.length, 'goal')), ...(event.scorers.length ? [scorersBoard(event.scorers)] : [])];
    default: return [];
  }
};

/** Shows an event on the big screen for a few seconds; a newer event replaces it, like the commentary. */
const showOnScreen = (event, now) => {
  const [look, ...parts] = screenParts(event, now);
  clearWaiting();
  if (!overlay) {
    overlay = el('div', 'stm-overlay', el('style', '', SCREEN_CSS));
    // The announcer says it all.
    overlay.setAttribute('aria-hidden', 'true');
    window.document.body.append(overlay);
  }
  if (scene) scene.remove();
  const stay = event.type === 'fullTime' ? FULL_TIME_MS : SCREEN_MS;
  const current = el('div', `stm-scene stm-${look}`, ...parts);
  current.style.cssText = `--stay: ${stay}ms`;
  overlay.append(current);
  scene = current;
  sceneEndsAt = Date.now() + stay;
  const id = setTimeout(() => {
    timers.delete(id);
    current.remove();
    if (scene === current) scene = null;
  }, stay);
  timers.add(id);
};

/** Like a queued line, a queued event's scene waits until the current scene is over. */
const showAfterScene = (event, now) => {
  const wait = scene ? sceneEndsAt - Date.now() : 0;
  if (wait <= 0) return showOnScreen(event, now);
  clearWaiting();
  waiting = setTimeout(() => showOnScreen(event, now), wait);
  timers.add(waiting);
};

// ---------- Wiring ----------

let state = { combo: 0, lastGoalAt: -Infinity, lastExit: { ids: [], at: -Infinity } };
// Chrome loads voices asynchronously; asking early means they are ready by the first event.
if (window.speechSynthesis) window.speechSynthesis.getVoices();
const timers = new Set();

/** Plays an event's cues and commentary; `queue` waits for the current line instead of cutting it off. */
const perform = (event, queue = false) => {
  const result = react(event, state, Date.now());
  state = result.state;
  if (muted) return;
  playCues(result.cues);
  (queue ? showAfterScene : showOnScreen)(event, state);
  say(result, queue);
};

const later = (fn, wait) => {
  const id = setTimeout(() => {
    timers.delete(id);
    fn();
  }, wait);
  timers.add(id);
};

// The app's day, which can start later than midnight.
let day = { todayStr: '', startOfNextDayDiffMs: 0 };
// Every task as it was before the latest change; the update hooks only say what it looks like now.
let known = new Map();
const lookAround = async () => {
  day = await PluginAPI.getDayContext();
  known = new Map((await PluginAPI.getTasks()).map((task) => [task.id, task]));
};

/** The app's day of a point in time, as YYYY-MM-DD like a task's dueDay. */
const dayOf = (time) => {
  const d = new Date(time - day.startOfNextDayDiffMs);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const dueDayOf = (task) => (task.dueWithTime ? dayOf(task.dueWithTime) : task.dueDay);

/** Done, and not just closed as "won't do", which is no goal. */
const hasScored = (task) => task.isDone && !(task.wontDoOn && task.wontDoOn === task.doneOn);

PluginAPI.registerHook('dataChanged', lookAround);
PluginAPI.registerHook('dayChange', lookAround);

PluginAPI.registerHook('taskComplete', ({ task }) => perform({ type: 'goal', task }));

PluginAPI.registerHook('currentTaskChange', ({ current, previous }) => {
  later(() => {
    const { ids, at } = state.lastExit;
    // A deleted task takes its subtasks along, but the hook only names the task itself.
    const hasLeft = (task) => task.isDone || ((ids.includes(task.id) || ids.includes(task.parentId)) && Date.now() - at < EXIT_WINDOW_MS);
    const previousLeft = previous && hasLeft(previous);
    if (current && previous && !previousLeft) perform({ type: 'substitution', task: current, from: previous });
    else if (current) perform({ type: current.id === state.paused ? 'secondHalf' : 'kickoff', task: current }, previousLeft); // let the goal call finish
    else if (previous && !previousLeft) perform({ type: 'halftime', task: previous });
  }, SETTLE_MS);
});

PluginAPI.registerHook('taskUpdate', ({ task, changes }) => {
  const before = known.get(task.id);
  known.set(task.id, task);
  // taskComplete celebrates the goals.
  if (!before || changes.isDone) return;
  const [from, to] = [dueDayOf(before), dueDayOf(task)];
  if (changes.isDone === false) hasScored(before) && perform({ type: 'disallowed', task });
  // The first plan for a task is no delay, and neither is bringing an overdue one back to today.
  else if (from && to > from && to > day.todayStr) perform({ type: 'postponed', task, days: (Date.parse(to) - Date.parse(from)) / 86400000 });
  else if (task.projectId !== before.projectId) perform({ type: 'transfer', task });
});

PluginAPI.registerHook('taskDelete', ({ taskIds, taskId }) => {
  const ids = taskIds || [taskId];
  perform({ type: 'redCard', ids, task: known.get(ids[0]) });
});

// The app waits for this before it archives the day, which can also be an earlier one.
PluginAPI.registerHook('finishDay', async ({ date }) => {
  if (muted) return;
  const tasks = (await Promise.all([PluginAPI.getTasks(), PluginAPI.getArchivedTasks()])).flat();
  const scorers = tasks.filter((task) => hasScored(task) && dayOf(task.doneOn) === date).sort((a, b) => a.doneOn - b.doneOn);
  perform({ type: 'fullTime', scorers, isToday: date === day.todayStr });
});

const MODES = { mute: 'Mute', system: 'System voice', neural: 'Michael (neural)' };
const SLIDER = 'ridonculous-stadium-mode-slider';

const currentMode = () => {
  if (muted) return 'mute';
  return window.localStorage.getItem(NEURAL_KEY) === 'true' ? 'neural' : 'system';
};

const setMode = (mode) => {
  muted = mode === 'mute';
  setLoudness();
  window.localStorage.setItem(MUTE_KEY, String(muted));
  if (mode !== 'mute') window.localStorage.setItem(NEURAL_KEY, String(mode === 'neural'));
  if (mode === 'mute') {
    interrupt();
    clearWaiting();
    if (scene) scene.remove();
    scene = null;
    PluginAPI.showSnack({ msg: 'Stadium Mode muted', type: 'INFO', ico: 'campaign' });
    return;
  }
  gatherCrowds();
  if (mode === 'system') stopNeural();
  if (mode === 'neural' && !worker) {
    PluginAPI.showSnack({ msg: 'Stadium Mode: loading Michael, about 110 MB the first time...', type: 'INFO', ico: 'campaign' });
    loadNeural(true);
    return;
  }
  PluginAPI.showSnack({ msg: 'Stadium Mode is live!', type: 'INFO', ico: 'campaign' });
  perform({ type: 'kickoff', task: { title: 'Stadium Mode' } });
};

// One dialog for everything; picking Michael doubles as the consent for the neural download.
const chooseMode = async (firstRun) => {
  const mode = firstRun ? 'neural' : currentMode();
  const choice = await PluginAPI.openDialog({
    title: firstRun ? 'Welcome to Stadium Mode!' : 'Stadium Mode',
    htmlContent:
      `<p>${firstRun ? 'Pick the voice for the stadium. You can change it later with the megaphone button in the header.' : `Currently: <strong>${MODES[mode]}</strong>`}</p>` +
      `<p><label for="${SLIDER}">Volume</label><input id="${SLIDER}" type="range" min="0" max="100" step="5" value="${volume * 100}" style="display: block; width: 100%; box-sizing: border-box; padding: 8px 0; border: 0; background: none; accent-color: var(--c-primary)"></p>` +
      '<p><strong>Michael</strong> is a neural stadium announcer (Kokoro) played through a stadium PA. ' +
      'Choosing him downloads about <strong>110 MB</strong> once: code from <code>cdn.jsdelivr.net</code> and the voice model from <code>huggingface.co</code>. ' +
      'Speech is then generated on this device, so task titles are not sent anywhere. Expect the first lines to be a few seconds late.</p>' +
      '<p><strong>System voice</strong> is the speech engine of this device. Some systems only have online voices, which get to see the task titles they read.</p>',
    buttons: Object.entries(MODES).map(([key, label]) => ({ label, ...(key === mode ? { color: 'primary', raised: true } : {}) })),
  });
  const picked = Object.keys(MODES).find((key) => MODES[key] === choice);
  if (picked) setMode(picked);
};

// The app removes event handlers from a dialog's HTML, so the page listens for the slider.
const onSlide = ({ type, target }) => {
  if (target.id !== SLIDER) return;
  volume = target.value / 100;
  window.localStorage.setItem(VOLUME_KEY, target.value);
  setLoudness();
  if (type === 'change') playCues(['whistle']);
};
for (const type of ['input', 'change']) window.document.addEventListener(type, onSlide);

PluginAPI.registerHeaderButton({ label: 'Stadium Mode', icon: 'campaign', onClick: () => chooseMode(false) });
PluginAPI.registerConfigHandler?.(() => chooseMode(false));

// First run: ask right away instead of waiting for someone to find the header button.
// Marked as asked before the dialog opens, so any answer (even closing it) keeps it from coming back.
if (window.localStorage.getItem(NEURAL_KEY) === null) {
  window.localStorage.setItem(NEURAL_KEY, 'false');
  chooseMode(true);
}

lookAround();
// Once the app has settled; an event before that records its own crowd.
later(gatherCrowds, 3000);
// Already downloaded once, so this loads from the browser cache.
if (window.localStorage.getItem(NEURAL_KEY) === 'true' && !muted) loadNeural(false);

PluginAPI.onUnload(() => {
  unloaded = true;
  delete window[INSTANCE_FLAG];
  stopNeural();
  for (const id of timers) clearTimeout(id);
  timers.clear();
  for (const type of ['input', 'change']) window.document.removeEventListener(type, onSlide);
  if (window.speechSynthesis) window.speechSynthesis.cancel();
  if (ctx) ctx.close();
  ctx = null;
  if (overlay) overlay.remove();
  overlay = null;
});
