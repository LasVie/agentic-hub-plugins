import { createScore } from './score.mjs';
import { VEHICLES } from './vehicles.mjs';

// All score and SFX are synthesized. Optional Mandarin speech uses the App's local endpoint.
const weapons = {
  sidearm: [207, 89, 2680, .12, 'triangle', .45],
  revolver: [154, 48, 1820, .22, 'sawtooth', .62],
  smg: [256, 125, 3360, .073, 'square', .27],
  shotgun: [107, 46, 1550, .28, 'triangle', .66],
  rifle: [184, 73, 2370, .12, 'sawtooth', .43],
  sniper: [228, 52, 3940, .29, 'triangle', .56],
  grenade: [74, 28, 525, .34, 'sine', .63],
  launcher: [282, 69, 955, .32, 'triangle', .54],
  repeater: [582, 226, 4620, .16, 'sine', .38],
  turret: [105, 31, 760, .31, 'sawtooth', .67],
};
const engines = {
  // Waveform, idle pitch, speed/pitch slope, body filter, idle level, harmonics,
  // mechanical noise, and regular blade, track or servo pulses.
  road: ['triangle', 41, .24, 420, .041, 2.03, .10, 0],
  diesel: ['triangle', 33, .16, 350, .057, 1.52, .19, 0],
  bike: ['sawtooth', 62, .28, 440, .037, 2.02, .09, 0],
  tracked: ['sawtooth', 26, .14, 290, .067, 3.87, .27, 11],
  rotor: ['triangle', 35, .15, 365, .046, 1.51, .24, 14],
  heavyRotor: ['triangle', 28, .14, 320, .063, 1.48, .32, 10],
  propeller: ['triangle', 48, .22, 440, .042, 1.99, .23, 20],
  jet: ['sawtooth', 58, .25, 620, .031, 4.63, .31, 0],
  field: ['sine', 67, .17, 580, .052, 2.76, .07, 7],
  mech: ['triangle', 33, .17, 300, .061, 3.21, .15, 3],
};
const impacts = {
  punch: [98, 52, 770, .12, 'triangle', .38],
  collision: [120, 41, 780, .16, 'triangle', .62],
  armor: [279, 92, 1400, .24, 'triangle', .43],
  energy: [440, 53, 1560, .40, 'sine', .54],
  shield: [810, 285, 2600, .21, 'sine', .39],
  boost: [190, 380, 1200, .22, 'triangle', .39],
  equipment: [460, 218, 3200, .27, 'triangle', .35],
  creature: [90, 29, 760, .29, 'triangle', .46],
  'creature-cue': [233, 136, 940, .24, 'triangle', .27],
  'creature-hit': [188, 55, 970, .15, 'triangle', .35],
  'creature-strike': [104, 36, 930, .24, 'sawtooth', .52],
  'creature-fall': [81, 26, 520, .36, 'triangle', .51],
  land: [66, 32, 500, .25, 'triangle', .40],
  repair: [539, 240, 2400, .16, 'triangle', .23],
  signal: [550, 765, 1800, .18, 'sine', .29],
};
const materials = {
  metal: [529, 170, 2620, .25, 'triangle', .45],
  glass: [1135, 402, 4980, .25, 'sine', .40],
  wood: [184, 72, 1430, .19, 'triangle', .45],
  stone: [101, 38, 810, .31, 'triangle', .63],
};
const surfaces = {
  grass: [670, 142, .13], wood: [1120, 169, .11], metal: [1750, 219, .10],
  pavement: [990, 112, .083], sand: [490, 96, .11],
};
const materialNames = {
  barrier: 'stone', masonry: 'stone', building: 'stone', concrete: 'stone', tile: 'stone',
  crate: 'wood', tree: 'wood', bench: 'wood', hut: 'wood', timber: 'wood',
  container: 'metal', gantry: 'metal', fence: 'metal', bollard: 'metal', barrel: 'metal',
  light: 'glass', window: 'glass', sign: 'glass',
};
const cityBeds = {
  // Near traffic/plant noise, high air or water texture, and occasional foreground detail.
  market: [310, .126, 1570, .056, 'tram'],
  foundry: [230, .144, 1790, .046, 'tram'],
  'foundry-south': [159, .158, 1200, .060, 'crane'],
  tidefront: [121, .114, 800, .115, 'buoy'],
  exchange: [253, .104, 1110, .098, 'buoy'],
  fort: [155, .158, 1330, .052, 'crane'],
  heights: [197, .073, 1500, .105, 'bird'],
  marina: [234, .095, 1450, .093, 'bird'],
};
const priorities = { director: 1, dispatch: 2, npc: 3 };
const ticketPattern = /^[A-Za-z0-9_-]{32}$/;
const speechEngines = new Set(['local-neural', 'macos-system']);
const speechTimeout = 33000;
const maxQueuedSpeechAge = 15000;
const retryDelays = [250, 500, 1000, 1500, 2200, 3000];
const gainValue = (value, previous) => Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : previous;
const stereoPositions = [-.84, -.55, -.28, 0, .28, .55, .84];

function endNodes(source, ...nodes) {
  source.onended = () => { source.disconnect(); for (const node of nodes) node.disconnect(); };
}

function waitForSpeechSlot(delay, signal) {
  return new Promise(resolve => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, delay);
    signal.addEventListener('abort', done, { once: true });
    if (signal.aborted) done();
  });
}

function placeSound(position, listener) {
  if (!Number.isFinite(position?.x) || !Number.isFinite(position?.y) ||
      !Number.isFinite(listener?.x) || !Number.isFinite(listener?.y)) return { slot: 3, level: 1 };
  const dx = position.x - listener.x, dy = position.y - listener.y;
  const dz = (position.z ?? 0) - (listener.z ?? 0);
  const distance = Math.hypot(dx, dy, dz * 1.5);
  const slot = 3 + Math.round(dx / (Math.abs(dx) + 148) * 3);
  return { slot, level: distance > 900 ? 0 : 1 / (1 + (distance / 156) ** 1.32) };
}

export function createSound() {
  let context, master, music, effects, dialogue, score, noise;
  let engine, engineGain, engineFilter, siren, sirenGain, skidGain, skidFilter;
  let effectsPresence, harmonics, harmonicGain, motorNoise, motorFilter, motorPulse, pulseDepth;
  let city, air, reflections, spatial;
  let ambience = { mode: 'exploration', paused: true };
  let nextFootstep = 0, nextDetail = 0, nextMechStep = 0, stepCount = 0, textureOffset = 0;
  let voice = null, pendingVoice = null;
  const cues = new Map();
  const mix = { muted: false, voiceEnabled: false, musicMuted: false, effectsMuted: false, dialogueMuted: false,
    musicVolume: .57, effectsVolume: .59, dialogueVolume: .80 };

  function updateMix() {
    if (!context) return;
    const at = context.currentTime;
    const ducked = Boolean(voice?.source);
    master.gain.setTargetAtTime(mix.muted ? 0 : .81, at, .055);
    music.gain.setTargetAtTime(mix.musicMuted ? 0 : mix.musicVolume * (ducked ? .24 : 1), at, ducked ? .034 : .31);
    effects.gain.setTargetAtTime(mix.effectsMuted ? 0 : mix.effectsVolume * (ducked ? .48 : 1), at, ducked ? .026 : .24);
    effectsPresence.gain.setTargetAtTime(ducked ? -4.5 : 0, at, ducked ? .03 : .23);
    dialogue.gain.setTargetAtTime(mix.dialogueMuted ? 0 : mix.dialogueVolume, at, .072);
    score.update(ambience.mode, !ambience.paused && !globalThis.document?.hidden && !mix.muted &&
      !mix.musicMuted && mix.musicVolume > 0 && context.state === 'running');
  }

  function filter(type, frequency, gain = 0) {
    const node = context.createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    node.gain.value = gain;
    return node;
  }

  function panner(pan, bus) {
    if (!context.createStereoPanner) return bus;
    const node = context.createStereoPanner();
    node.pan.value = pan;
    node.connect(bus);
    return node;
  }

  function noiseLoop(buffer, type, frequency, pan = 0) {
    const source = context.createBufferSource(), band = filter(type, frequency), gain = context.createGain();
    source.buffer = buffer;
    source.loop = true;
    gain.gain.value = 0;
    source.connect(band).connect(gain).connect(panner(pan, effects));
    source.start();
    return { band, gain };
  }

  function makeNoise(duration, seed, softEdges = false) {
    const buffer = context.createBuffer(1, Math.floor(context.sampleRate * duration), context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const fade = softEdges ? Math.min(1, i / 96, (samples.length - 1 - i) / 96) : 1;
      samples[i] = (seed / 2147483648 - 1) * .62 * fade;
    }
    return buffer;
  }

  function start() {
    if (context) {
      if (context.state === 'suspended') void context.resume().catch(() => {});
      return;
    }
    if (typeof globalThis.AudioContext !== 'function') return;
    context = new AudioContext();
    master = context.createGain();
    music = context.createGain();
    effects = context.createGain();
    dialogue = context.createGain();
    music.gain.value = effects.gain.value = dialogue.gain.value = 0;
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.ratio.value = 3.5;
    limiter.attack.value = .004;
    limiter.release.value = .16;
    master.connect(limiter).connect(context.destination);
    effectsPresence = filter('peaking', 2300);
    effectsPresence.Q.value = .72;
    effects.connect(effectsPresence).connect(master);
    music.connect(master);
    const voiceCompressor = context.createDynamicsCompressor();
    voiceCompressor.threshold.value = -19;
    voiceCompressor.ratio.value = 2.1;
    voiceCompressor.attack.value = .015;
    voiceCompressor.release.value = .16;
    dialogue.connect(voiceCompressor).connect(master);
    reflections = [panner(-.46, dialogue), panner(.46, dialogue)];
    spatial = stereoPositions.map(pan => panner(pan, effects));
    score = createScore(context, music);
    engine = context.createOscillator();
    engine.type = 'triangle';
    engine.frequency.value = 36;
    engineGain = context.createGain();
    engineGain.gain.value = 0;
    engineFilter = filter('lowpass', 400);
    engine.connect(engineFilter).connect(engineGain).connect(effects);
    engine.start();
    harmonics = context.createOscillator();
    harmonics.type = 'sine';
    harmonicGain = context.createGain();
    harmonicGain.gain.value = 0;
    harmonics.connect(harmonicGain).connect(effects);
    harmonics.start();
    siren = context.createOscillator();
    siren.type = 'sine';
    siren.frequency.value = 585;
    sirenGain = context.createGain();
    sirenGain.gain.value = 0;
    siren.connect(sirenGain).connect(effects);
    siren.start();
    noise = makeNoise(1.2, 17517);
    ({band: skidFilter, gain: skidGain} = noiseLoop(noise, 'bandpass', 970));
    skidFilter.Q.value = 1.25;
    ({band: motorFilter, gain: motorNoise} = noiseLoop(noise, 'lowpass', 520));
    motorPulse = context.createOscillator();
    motorPulse.frequency.value = 0;
    pulseDepth = context.createGain();
    pulseDepth.gain.value = 0;
    motorPulse.connect(pulseDepth).connect(motorNoise.gain);
    motorPulse.start();
    city = noiseLoop(makeNoise(2.7, 62907, true), 'bandpass', 310, -.19);
    city.band.Q.value = .68;
    air = noiseLoop(makeNoise(3.2, 6029, true), 'bandpass', 1570, .23);
    air.band.Q.value = .62;
    globalThis.document?.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        cancelSpeech();
        const now = context.currentTime;
        for (const channel of [engineGain, harmonicGain, motorNoise, pulseDepth, sirenGain, skidGain, city.gain, air.gain]) {
          channel.gain.setTargetAtTime(0, now, .05);
        }
      }
      updateMix();
    });
    updateMix();
    void context.resume().then(updateMix).catch(() => {});
  }

  function settings(values = {}) {
    if (typeof values.nextMuted === 'boolean') mix.muted = values.nextMuted;
    for (const name of ['voiceEnabled','musicMuted','effectsMuted','dialogueMuted']) {
      if (typeof values[name] === 'boolean') mix[name] = values[name];
    }
    for (const name of ['musicVolume','effectsVolume','dialogueVolume']) mix[name] = gainValue(values[name], mix[name]);
    if (mix.muted || !mix.voiceEnabled || mix.dialogueMuted || mix.dialogueVolume <= 0) cancelSpeech();
    updateMix();
  }

  function finishSpeech(turn, stop = false) {
    if (voice !== turn) return;
    voice = null;
    clearTimeout(turn.timeout);
    if (stop) turn.controller.abort();
    if (turn.source) {
      turn.source.onended = null;
      if (stop) turn.source.stop();
      turn.source.disconnect();
      // Preserve the director's early reflection when a line plays to completion.
      const clean = () => turn.nodes.forEach(node => node.disconnect());
      if (stop || turn.channel !== 'director') clean();
      else setTimeout(clean, 120);
    }
    updateMix();
    turn.notify(false, turn.engine);
    if (pendingVoice) {
      const next = pendingVoice;
      pendingVoice = null;
      if (performance.now() - next.requestedAt < maxQueuedSpeechAge) {
        void playSpeech(next.channel, next.token, next.notify).then(next.resolve);
      } else next.resolve(false);
    }
  }

  function cancelSpeech(channel) {
    if (pendingVoice && (!channel || pendingVoice.channel === channel)) {
      pendingVoice.resolve(false);
      pendingVoice = null;
    }
    if (voice && (!channel || voice.channel === channel)) finishSpeech(voice, true);
  }

  async function speak({channel, text, token}, notify = () => {}) {
    if (!context || context.state !== 'running' || globalThis.document?.hidden || mix.muted || mix.dialogueMuted || !mix.voiceEnabled ||
        mix.dialogueVolume <= 0 || !priorities[channel] || typeof text !== 'string' ||
        !text.trim() || !ticketPattern.test(token ?? '') ||
        (voice && priorities[channel] < priorities[voice.channel])) return false;
    if (voice?.token === token || pendingVoice?.token === token) return false;
    if (voice?.channel === channel) {
      if (pendingVoice) pendingVoice.resolve(false);
      return new Promise(resolve => {
        pendingVoice = { channel, token, notify, resolve, requestedAt: performance.now() };
      });
    }
    cancelSpeech();
    return playSpeech(channel, token, notify);
  }

  function voicePath(turn, source) {
    const highpass = filter('highpass', turn.channel === 'dispatch' ? 215 : turn.channel === 'director' ? 58 : 80);
    const lowpass = filter('lowpass', turn.channel === 'dispatch' ? 4100 : 11900);
    const presence = filter('peaking', turn.channel === 'dispatch' ? 1390 : 2120, 1.8);
    presence.Q.value = .72;
    turn.nodes = [highpass, presence, lowpass];
    source.connect(highpass).connect(presence).connect(lowpass);
    if (turn.channel !== 'director') {
      lowpass.connect(dialogue);
      return;
    }
    const body = filter('lowshelf', 185, 2.4);
    lowpass.connect(body).connect(dialogue);
    turn.nodes.push(body);
    for (let index = 0; index < reflections.length; index++) {
      const delay = context.createDelay(.12), wet = context.createGain();
      const rolledOff = filter('lowpass', 1850);
      delay.delayTime.value = index === 0 ? .043 : .083;
      wet.gain.value = index === 0 ? .13 : .085;
      body.connect(delay).connect(rolledOff).connect(wet).connect(reflections[index]);
      turn.nodes.push(delay, rolledOff, wet);
    }
  }

  async function playSpeech(channel, token, notify) {
    const turn = { channel, token, notify, controller: new AbortController(), source: null, engine: null };
    voice = turn;
    turn.timeout = setTimeout(() => finishSpeech(turn, true), speechTimeout);
    try {
      const options = { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticket: token }), signal: turn.controller.signal };
      let response = await fetch('/api/speech', options);
      // A preempted request can hold the local renderer until its current line completes.
      for (const backoff of retryDelays) {
        if (response.status !== 409 || voice !== turn) break;
        await response.body?.cancel();
        await waitForSpeechSlot(backoff, turn.controller.signal);
        if (voice !== turn) return false;
        response = await fetch('/api/speech', options);
      }
      if (!response.ok || !response.headers.get('Content-Type')?.startsWith('audio/wav')) {
        finishSpeech(turn);
        return false;
      }
      const data = await response.arrayBuffer();
      if (!data.byteLength || data.byteLength > 4_000_000 || voice !== turn) {
        finishSpeech(turn);
        return false;
      }
      const decoded = await context.decodeAudioData(data);
      if (voice !== turn || context.state !== 'running') {
        finishSpeech(turn);
        return false;
      }
      const source = context.createBufferSource();
      source.buffer = decoded;
      const engine = response.headers.get('X-Speech-Engine');
      turn.engine = speechEngines.has(engine) ? engine : null;
      voicePath(turn, source);
      source.onended = () => finishSpeech(turn);
      source.start();
      turn.source = source;
      clearTimeout(turn.timeout);
      updateMix();
      notify(true, turn.engine);
      return true;
    } catch {
      finishSpeech(turn);
      return false;
    }
  }

  function playingEffects() {
    return context?.state === 'running' && !globalThis.document?.hidden && !mix.muted && !mix.effectsMuted && mix.effectsVolume > 0;
  }

  function tone(frequency, length, intensity, end = frequency, wave = 'sine', offset = 0, output = effects, attack = .008) {
    if (!playingEffects()) return;
    const at = context.currentTime + offset;
    const oscillator = context.createOscillator(), gain = context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(frequency, at);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, end), at + length);
    gain.gain.setValueAtTime(.0001, at);
    gain.gain.exponentialRampToValueAtTime(intensity, at + attack);
    gain.gain.exponentialRampToValueAtTime(.0001, at + length);
    oscillator.connect(gain).connect(output);
    oscillator.start(at);
    oscillator.stop(at + length + .018);
    endNodes(oscillator, gain);
  }

  function texture(cutoff, length, strength, filterType = 'lowpass', offset = 0, output = effects, attack = .003) {
    const at = context.currentTime + offset;
    const source = context.createBufferSource(), gain = context.createGain(), band = filter(filterType, cutoff);
    source.buffer = noise;
    band.frequency.setValueAtTime(cutoff, at);
    band.frequency.exponentialRampToValueAtTime(Math.max(90, cutoff * .52), at + length);
    gain.gain.setValueAtTime(.0001, at);
    gain.gain.exponentialRampToValueAtTime(strength, at + attack);
    gain.gain.exponentialRampToValueAtTime(.0001, at + length);
    source.connect(band).connect(gain).connect(output);
    textureOffset = (textureOffset + .071) % .27;
    source.start(at, textureOffset);
    source.stop(at + length + .015);
    endNodes(source, band, gain);
  }

  function selectImpact(kind, weapon, material) {
    if (kind === 'blast') return [59, 27, weapon === 'turret' ? 660 : 590, .36, 'sine', .67];
    if (kind === 'destruction' || kind === 'scenery-hit') {
      const voice = materials[materialNames[material] ?? material] ?? materials.stone;
      if (kind === 'destruction') return voice;
      const [pitch, end, cutoff, duration, shape, amount] = voice;
      return [pitch, end, cutoff, duration * .57, shape, amount * .56];
    }
    return impacts[kind] ?? weapons[weapon] ?? impacts.collision;
  }

  function burst(kind, weapon, strength = .45, material = '', position, listener) {
    if (!playingEffects()) return;
    const { slot, level } = placeSound(position, listener);
    if (!level) return;
    const output = spatial[slot];
    const now = context.currentTime;
    const remote = level < .42;
    const cue = remote ? `${kind}:remote` : kind;
    if (now - (cues.get(cue) ?? -Infinity) < (remote ? .09 : kind === 'shot' ? .045 : .055)) return;
    cues.set(cue, now);
    if (kind === 'reload') {
      texture(2400, .055, .37 * level, 'bandpass', 0, output);
      tone(640, .052, .102 * level, 375, 'triangle', 0, output);
      texture(1770, .072, .32 * level, 'bandpass', .112, output);
      tone(302, .059, .11 * level, 205, 'triangle', .134, output);
      return;
    }
    if (kind === 'launch' && weapon === 'grenade') {
      tone(910, .037, .10 * level, 619, 'triangle', 0, output);
      texture(2820, .078, .27 * level, 'bandpass', .027, output);
      tone(264, .11, .081 * level, 126, 'sine', .031, output);
      return;
    }
    if (kind === 'enter' || kind === 'exit') {
      texture(2390, .055, .27 * level, 'bandpass', 0, output);
      tone(kind === 'enter' ? 176 : 258, .104, .090 * level, 84, 'triangle', .037, output);
      texture(830, .081, .23 * level, 'lowpass', .039, output);
      return;
    }
    const [pitch, end, cutoff, duration, shape, loudness] = selectImpact(kind, weapon, material);
    const force = (.55 + gainValue(strength, .45) * .45) * level;
    texture(cutoff, duration, loudness * force, weapon === 'repeater' && kind !== 'blast' ? 'bandpass' : 'lowpass', 0, output);
    tone(pitch, duration, loudness * force * .37, end, shape, 0, output);
    if (kind === 'shot' || kind === 'turret') {
      texture(Math.min(6900, cutoff * 1.92), .041, .71 * force, 'highpass', 0, output);
      tone(575 + pitch * 2, .046, .11 * force, 361, 'triangle', .024, output);
      // Short reflections help shots read as blasts across the city.
      if (weapon !== 'smg' && weapon !== 'repeater') {
        texture(cutoff * .61, duration * .63, loudness * force * .27, 'bandpass', .077, output);
      }
    } else if (kind === 'blast') {
      texture(3490, .062, .46 * force, 'highpass', 0, output);
      tone(61, .53, .271 * force, 24, 'sine', .018, output, .018);
      texture(384, .65, .55 * force, 'lowpass', .063, output, .040);
      texture(1420, .26, .32 * force, 'bandpass', .134, output);
      texture(2180, .14, .18 * force, 'bandpass', .290, output);
    } else if (kind === 'destruction' || kind === 'scenery-hit') {
      const surface = materialNames[material] ?? material;
      const glassOrMetal = surface === 'metal' || surface === 'glass';
      texture(cutoff * 1.8, .055, .44 * force, glassOrMetal ? 'highpass' : 'bandpass', 0, output);
      if (kind === 'destruction') {
        const debrisPitch = glassOrMetal ? pitch * 1.76 : pitch * .63;
        tone(debrisPitch, .20, .113 * force, debrisPitch * .66, glassOrMetal ? 'sine' : 'triangle', .045, output);
        texture(cutoff * .83, .19, loudness * force * .48, 'bandpass', .10, output);
        texture(cutoff * .57, .16, loudness * force * .28, 'lowpass', .23, output);
      }
    } else if (kind === 'collision' || kind === 'land' || kind === 'punch') {
      texture(kind === 'punch' ? 1490 : 2590, .074, .39 * force, 'bandpass', .012, output);
      if (kind !== 'punch') tone(53, .25, .17 * force, 25, 'sine', .027, output);
    } else if (kind === 'equipment' || kind === 'armor' || kind === 'energy' || kind === 'shield' || kind === 'boost') {
      tone(540, .20, .14 * force, 866, 'sine', .011, output, .027);
      tone(891, .26, .10 * force, kind === 'boost' ? 1627 : 288, 'triangle', .055, output);
      tone(1485, .15, .064 * force, 800, 'sine', .14, output);
    }
    if (weapon === 'repeater' && kind === 'shot') tone(872, .11, .124 * force, 365, 'sine', 0, output);
  }

  function step(surface = 'pavement', running = false, suit = false) {
    if (!playingEffects()) return;
    const [cutoff, pitch, length] = surfaces[surface] ?? surfaces.pavement;
    const weight = running ? 1.34 : 1;
    const foot = stepCount++ % 2 ? 2 : 4;
    const offset = foot === 2 ? .91 : 1.09;
    const output = spatial[foot];
    texture(cutoff * offset, length, .21 * weight, 'bandpass', 0, output);
    tone(pitch * offset, .071, .078 * weight, pitch * .68, 'triangle', 0, output);
    if (suit) {
      tone(83, .13, .104 * weight, 48, 'sine', .005, output);
      texture(2570, .093, .14, 'highpass', .028, output);
    }
  }

  function ambientDetail(detail, time) {
    if (time < nextDetail) return;
    nextDetail = time + 7.1 + 4.3 * (.5 + .5 * Math.sin(time * 1.17));
    const output = spatial[Math.sin(time * .87) < 0 ? 1 : 5];
    if (detail === 'tram') {
      tone(402, .31, .045, 355, 'sine', 0, output);
      tone(704, .19, .024, 637, 'sine', .12, output);
      texture(310, .44, .077, 'bandpass', .055, output, .12);
    } else if (detail === 'crane') {
      tone(527, .22, .038, 401, 'triangle', 0, output);
      texture(814, .63, .092, 'bandpass', 0, output, .071);
    } else if (detail === 'buoy') {
      tone(185, .58, .062, 169, 'sine', 0, output, .055);
      tone(378, .34, .028, 322, 'sine', .02, output, .06);
    } else {
      tone(1899, .098, .029, 1532, 'sine', 0, output);
      tone(2203, .075, .026, 1750, 'sine', .11, output);
      tone(1824, .11, .020, 1420, 'sine', .23, output);
    }
  }

  function update(vehicle, paused, worldTime = 0, scene = {}) {
    if (!context) return;
    const mode = scene.encounter ? 'encounter' : scene.pursuit ? 'pursuit' : 'exploration';
    if (ambience.mode !== mode || ambience.paused !== paused) {
      ambience = {mode, paused};
      updateMix();
    }
    const time = context.currentTime;
    const active = !paused && playingEffects();
    const speed = Math.abs(vehicle?.speed || 0);
    const profile = VEHICLES[vehicle?.type];
    const [wave, base, pitch, cutoff, idle, harmonic, textureDepth, pulsing] = engines[profile?.sound] ?? engines.road;
    const altitude = Math.max(0, vehicle?.z ?? 0);
    const ratio = Math.min(1, speed / (profile?.maxSpeed || 260));
    const rpm = base + speed * pitch + altitude * (profile?.kind === 'helicopter' ? .078 : .019);
    if (engine.type !== wave) engine.type = wave;
    engine.frequency.setTargetAtTime(rpm, time, .10);
    engineFilter.frequency.setTargetAtTime(cutoff + ratio * cutoff * .73, time, .09);
    const level = vehicle && active ? Math.min(.215, idle + ratio * .174) : 0;
    engineGain.gain.setTargetAtTime(level, time, .06);
    harmonics.frequency.setTargetAtTime(rpm * harmonic, time, .07);
    harmonicGain.gain.setTargetAtTime(level * (.16 + ratio * .24), time, .07);
    const motorLevel = level * textureDepth * (1.1 + ratio);
    motorFilter.frequency.setTargetAtTime(cutoff + ratio * 930, time, .10);
    motorNoise.gain.setTargetAtTime(motorLevel, time, .085);
    motorPulse.frequency.setTargetAtTime(pulsing ? pulsing + ratio * 4 : 0, time, .095);
    pulseDepth.gain.setTargetAtTime(pulsing ? motorLevel * .75 : 0, time, .10);
    const sirenIsActive = profile?.ability === 'siren' && vehicle.sirenUntil > worldTime && active;
    const emergency = profile?.family === 'emergency';
    siren.frequency.setTargetAtTime((emergency ? 490 : 675) + (emergency ? 175 : 220) * Math.sin(time * 7.5), time, .065);
    sirenGain.gain.setTargetAtTime(sirenIsActive ? .084 : 0, time, .06);
    const slip = active ? Math.max(0, (vehicle?.skid ?? 0) - .17) : 0;
    skidFilter.frequency.setTargetAtTime(720 + speed * 3.9, time, .075);
    skidGain.gain.setTargetAtTime(slip * .55, time, .06);
    const [hum, humLevel, wash, washLevel, detail] = cityBeds[scene.district] ?? cityBeds.market;
    const shelter = vehicle ? .57 : 1;
    const wind = Math.min(.14, altitude * .00055 + ratio * .09);
    city.band.frequency.setTargetAtTime(hum, time, .9);
    city.gain.gain.setTargetAtTime(active ? humLevel * shelter : 0, time, .65);
    air.band.frequency.setTargetAtTime(wash + wind * 5300, time, .65);
    air.gain.gain.setTargetAtTime(active ? washLevel * shelter + wind : 0, time, .44);
    if (active && mode === 'exploration' && !voice?.source && speed < 60) ambientDetail(detail, time);
    if (!vehicle && active && scene.moving && time >= nextFootstep) {
      step(scene.surface, scene.running, scene.suit);
      nextFootstep = time + (scene.running ? .24 : .38);
    }
    if (active && profile?.kind === 'mech' && speed > 30 && time >= nextMechStep) {
      tone(77, .17, .14, 38, 'sine', 0, effects);
      texture(1930, .12, .22, 'bandpass', .02);
      nextMechStep = time + (.46 - ratio * .17);
    }
  }

  return { start, settings, update, burst, speak, cancelSpeech, step,
    radio: () => {
      tone(411, .102, .097, 544);
      tone(625, .087, .050, 517, 'sine', .068);
    } };
}
