import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { createSound } from '../san-francisco-pursuit/assets/audio.mjs';

class Parameter {
  value = 0;
  setValueAtTime(value) { this.value = value; }
  setTargetAtTime(value) { this.value = value; }
  exponentialRampToValueAtTime(value) { this.value = value; }
}

class AudioNode {
  gain = new Parameter();
  frequency = new Parameter();
  detune = new Parameter();
  delayTime = new Parameter();
  Q = new Parameter();
  pan = new Parameter();
  threshold = new Parameter();
  ratio = new Parameter();
  attack = new Parameter();
  release = new Parameter();
  connected = [];
  connect(target) { this.connected.push(target); return target; }
  disconnect() { this.connected = []; }
  start() {}
  stop() { this.stopped = true; }
}

let audio, sound, requests;
const token = value => value.repeat(32);
const voice = (name, channel = 'director') => ({ channel, text: '旧金山街区电台已就绪。', token: token(name) });
const settle = () => new Promise(resolve => setImmediate(resolve));

class AudioContext {
  state = 'running';
  currentTime = 0;
  sampleRate = 8000;
  destination = new AudioNode();
  sources = [];
  constructor() { audio = this; }
  createGain() { return new AudioNode(); }
  createDynamicsCompressor() { return new AudioNode(); }
  createBiquadFilter() { return new AudioNode(); }
  createOscillator() { return new AudioNode(); }
  createStereoPanner() { return new AudioNode(); }
  createDelay() { return new AudioNode(); }
  createBuffer(_channels, length) {
    const data = new Float32Array(length);
    return { getChannelData: () => data };
  }
  createBufferSource() {
    const source = new AudioNode();
    this.sources.push(source);
    return source;
  }
  resume() { return Promise.resolve(); }
  decodeAudioData() { return Promise.resolve({ speech: true }); }
  get speech() { return this.sources.filter(source => source.buffer?.speech); }
}

const nativeFetch = globalThis.fetch;

beforeEach(() => {
  requests = [];
  globalThis.AudioContext = AudioContext;
  globalThis.fetch = async (_path, options) => {
    requests.push({ ticket: JSON.parse(options.body).ticket, signal: options.signal });
    return new Response(new Uint8Array(5), { headers: { 'Content-Type': 'audio/wav',
      'X-Speech-Engine': requests.length % 2 ? 'local-neural' : 'macos-system' } });
  };
  sound = createSound();
  sound.start();
  sound.settings({ voiceEnabled: true });
});

afterEach(() => {
  sound.cancelSpeech();
  delete globalThis.AudioContext;
  globalThis.fetch = nativeFetch;
});

test('same-channel speech keeps the active line and at most one fresh pending line', async () => {
  const activity = [];
  const notify = (active, engine) => activity.push([active, engine]);
  assert.equal(await sound.speak(voice('a'), notify), true);
  const replaced = sound.speak(voice('b'), notify);
  const latest = sound.speak(voice('c'), notify);
  assert.equal(await replaced, false);
  assert.deepEqual(requests.map(({ ticket }) => ticket), [token('a')]);
  assert.equal(audio.speech[0].stopped, undefined);
  audio.speech[0].onended();
  assert.equal(await latest, true);
  assert.deepEqual(requests.map(({ ticket }) => ticket), [token('a'), token('c')]);
  assert.deepEqual(activity, [[true, 'local-neural'], [false, 'local-neural'], [true, 'macos-system']]);
});

test('interactive NPC speech takes priority, and mute cancels its playback', async () => {
  assert.equal(await sound.speak(voice('d')), true);
  const queued = sound.speak(voice('e'));
  const npc = sound.speak(voice('f', 'npc'));
  assert.equal(await queued, false);
  assert.equal(await npc, true);
  assert.equal(audio.speech[0].stopped, true);
  assert.equal(await sound.speak(voice('g', 'dispatch')), false);
  sound.settings({ dialogueMuted: true });
  assert.equal(audio.speech[1].stopped, true);
  assert.equal(await sound.speak(voice('h')), false);
  assert.deepEqual(requests.map(({ ticket }) => ticket), [token('d'), token('f')]);
});

test('speech refuses invalid tickets and omits unrecognized engine labels', async () => {
  assert.equal(await sound.speak({ ...voice('i'), token: 'not-a-ticket' }), false);
  assert.equal(requests.length, 0);
  globalThis.fetch = async () => new Response(new Uint8Array(5),
    { headers: { 'Content-Type': 'audio/wav', 'X-Speech-Engine': 'injected-label' } });
  let engine = 'unset';
  assert.equal(await sound.speak(voice('j'), (_active, name) => { engine = name; }), true);
  assert.equal(engine, null);
});

test('dismissal aborts speech that is still being synthesized', async () => {
  globalThis.fetch = (_path, { signal }) => new Promise((_resolve, reject) => {
    requests.push({ signal });
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  const synthesis = sound.speak(voice('k', 'npc'));
  await settle();
  sound.cancelSpeech('npc');
  assert.equal(await synthesis, false);
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(audio.speech.length, 0);
});

test('an NPC turn waits through renderer contention with the original token and bounded retries', async () => {
  globalThis.fetch = async (_path, options) => {
    requests.push(JSON.parse(options.body).ticket);
    if (requests.length < 3) return new Response('busy', { status: 409 });
    return new Response(new Uint8Array(5), { headers: { 'Content-Type': 'audio/wav' } });
  };
  assert.equal(await sound.speak(voice('m', 'npc')), true);
  assert.deepEqual(requests, Array(3).fill(token('m')));
  assert.equal(audio.speech.length, 1);
});

test('nearby bursts use the rightward stereo bus, while distant bursts are inaudible', () => {
  const start = audio.sources.length;
  sound.burst('destruction', '', .9, 'glass', { x: 1200, y: 50 }, { x: 0, y: 0 });
  assert.equal(audio.sources.length, start);
  sound.burst('destruction', '', .9, 'glass', { x: 235, y: 0 }, { x: 0, y: 0 });
  const oneShot = audio.sources[start];
  assert.ok(oneShot);
  assert.ok(oneShot.connected[0].connected[0].connected[0].pan.value > 0);
});

test('a distant shot does not suppress the local weapon cue in the same frame', () => {
  sound.burst('shot', 'rifle', 1, '', { x: 450, y: 100 }, { x: 0, y: 0 });
  const afterRemote = audio.sources.length;
  sound.burst('shot', 'rifle', 1, '', { x: 0, y: 0 }, { x: 0, y: 0 });
  assert.ok(audio.sources.length > afterRemote);
});
