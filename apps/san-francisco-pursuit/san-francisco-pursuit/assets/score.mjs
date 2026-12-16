// Three original procedural arrangements share a grid so score changes can crossfade.
const GRID = 60 / 108 / 4;
const LOOK_AHEAD = .19;
const SHARED_CHORDS = [
  [45, 52, 55, 60, 64], [41, 48, 52, 55, 60], [48, 55, 59, 62, 67], [43, 50, 53, 57, 62],
];
const ENCOUNTER_CHORDS = [[38, 50, 53, 57, 62], [42, 54, 57, 60, 64], [41, 53, 56, 59, 65], [43, 55, 58, 60, 67]];
const EXPLORE_MELODY = [
  [76, 0, 0, 72, 0, 74, 0, 0, 79, 0, 0, 76, 0, 0, 72, 0],
  [72, 0, 0, 76, 0, 79, 0, 0, 81, 0, 0, 79, 0, 0, 76, 0],
  [74, 0, 0, 79, 0, 0, 76, 0, 83, 0, 0, 79, 0, 0, 76, 0],
  [74, 0, 0, 77, 0, 81, 0, 0, 79, 0, 74, 0, 0, 71, 0, 0],
];
const MODES = ['exploration', 'pursuit', 'encounter'];
const NOTE_BASE = 440;
const frequency = note => NOTE_BASE * 2 ** ((note - 69) / 12);
const percussionBuffers = new WeakMap();

function voice(context, output, note, at, length, amount, wave, attack = .022, pan = 0, detune = 0) {
  const source = context.createOscillator();
  const envelope = context.createGain();
  source.type = wave;
  source.frequency.value = frequency(note);
  source.detune.value = detune;
  envelope.gain.setValueAtTime(.0001, at);
  envelope.gain.exponentialRampToValueAtTime(amount, at + attack);
  envelope.gain.exponentialRampToValueAtTime(amount * .51, at + (length + attack) * .53);
  envelope.gain.exponentialRampToValueAtTime(.0001, at + length);
  const stereo = pan && context.createStereoPanner ? context.createStereoPanner() : null;
  if (stereo) {
    stereo.pan.value = pan;
    envelope.connect(stereo).connect(output);
  } else envelope.connect(output);
  source.connect(envelope);
  source.start(at);
  source.stop(at + length + .035);
  source.onended = () => { source.disconnect(); envelope.disconnect(); stereo?.disconnect(); };
}

function noiseDrum(context, output, at, clap) {
  let buffer = percussionBuffers.get(context);
  if (!buffer) {
    buffer = context.createBuffer(1, Math.round(context.sampleRate * .21), context.sampleRate);
    const samples = buffer.getChannelData(0);
    let seed = 883294;
    for (let index = 0; index < samples.length; index++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      samples[index] = seed / 2147483648 - 1;
    }
    percussionBuffers.set(context, buffer);
  }
  const source = context.createBufferSource(), filter = context.createBiquadFilter();
  const gain = context.createGain();
  source.buffer = buffer;
  filter.type = clap ? 'bandpass' : 'highpass';
  filter.frequency.value = clap ? 2100 : 5900;
  gain.gain.setValueAtTime(.0001, at);
  gain.gain.exponentialRampToValueAtTime(clap ? .061 : .020, at + .003);
  if (clap) {
    gain.gain.exponentialRampToValueAtTime(.023, at + .018);
    gain.gain.exponentialRampToValueAtTime(.041, at + .024);
  }
  const tail = clap ? .125 : .052;
  gain.gain.exponentialRampToValueAtTime(.0001, at + tail);
  source.connect(filter).connect(gain).connect(output);
  source.start(at);
  source.stop(at + tail + .01);
  source.onended = () => { source.disconnect(); filter.disconnect(); gain.disconnect(); };
}

function synthBeat(context, output, at, type) {
  if (type !== 'kick') {
    noiseDrum(context, output, at, type === 'clap');
    return;
  }
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = 'sine';
  oscillator.frequency.setValueAtTime(152, at);
  oscillator.frequency.exponentialRampToValueAtTime(54, at + .032);
  oscillator.frequency.exponentialRampToValueAtTime(39, at + .115);
  gain.gain.setValueAtTime(.0001, at);
  gain.gain.exponentialRampToValueAtTime(.154, at + .006);
  gain.gain.exponentialRampToValueAtTime(.0001, at + .21);
  oscillator.connect(gain).connect(output);
  oscillator.start(at);
  oscillator.stop(at + .23);
  oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
}

function explore(context, bus, step, bar, time) {
  const chord = SHARED_CHORDS[bar];
  if (step === 0) {
    voice(context, bus, chord[0], time, 1.94, .078, 'sine', .17);
    voice(context, bus, chord[1], time, 1.75, .029, 'triangle', .24, -.48, -6);
    voice(context, bus, chord[2], time, 1.75, .027, 'triangle', .27, .41, 4);
    voice(context, bus, chord[3], time, 1.91, .032, 'sine', .25, -.24, 6);
  }
  if (step === 7 || step === 12) voice(context, bus, chord[step === 7 ? 1 : 0], time, .49, .035, 'sine', .06);
  const melody = EXPLORE_MELODY[bar][step];
  if (melody) {
    voice(context, bus, melody, time, .54, .052, 'sine', .011, -.16);
    voice(context, bus, melody + 12, time, .18, .013, 'triangle', .007, .21);
    voice(context, bus, melody, time + GRID * 1.5, .42, .016, 'sine', .035, .54, -5);
  }
  if (step === 5 || step === 13) synthBeat(context, bus, time, 'hat');
}

function pursue(context, bus, step, bar, time) {
  const [root, fifth, third, upper] = SHARED_CHORDS[bar];
  if ([0, 3, 6, 8, 11, 14].includes(step)) synthBeat(context, bus, time, 'kick');
  if (step % 4 === 0 && step % 8 !== 0) synthBeat(context, bus, time, 'clap');
  if (step % 2 === 1) synthBeat(context, bus, time, 'hat');
  if (step % 2 === 0 || step === 15) {
    const note = [root - 12, root, root - 12, fifth - 12, root - 12, root, third - 12, fifth - 12][step >> 1];
    voice(context, bus, step === 15 ? root - 13 : note, time, .19, .073, 'triangle', .016);
  }
  if (step === 2 || step === 10 || step === 13) {
    voice(context, bus, upper + (step === 13 ? 7 : 0), time, .32, .033, 'sine', .025, .29);
    voice(context, bus, third + 12, time, .28, .020, 'triangle', .019, -.34);
  }
  if (step === 0 || step === 8) {
    voice(context, bus, upper - 12, time, .99, .019, 'triangle', .23, -.46, -6);
    voice(context, bus, third, time, .94, .023, 'sine', .19, .38);
  }
}

function encounter(context, bus, step, bar, time) {
  const [root, low, mid, upper, crest] = ENCOUNTER_CHORDS[bar];
  if ([0, 3, 6, 8, 10, 13, 15].includes(step)) {
    synthBeat(context, bus, time, step === 6 || step === 13 ? 'clap' : 'kick');
    voice(context, bus, (step === 10 ? root + 6 : root), time, .26, .087, 'triangle', .017);
  }
  if (step % 2 === 0) synthBeat(context, bus, time, 'hat');
  if (step === 0 || step === 8) {
    voice(context, bus, low, time, .99, .034, 'triangle', .15, -.37);
    voice(context, bus, mid, time, .98, .022, 'sine', .12, .39, 8);
  }
  if ([1, 4, 7, 9, 12].includes(step)) {
    const motif = step === 7 ? upper + 12 : step === 12 ? crest : crest + 12;
    voice(context, bus, motif, time, .24, .039, 'triangle', .019, step % 2 ? .26 : -.28);
    voice(context, bus, motif - 12, time + .055, .26, .013, 'sine', .03, step % 2 ? -.44 : .37);
  }
}

export function scheduleScoreStep(context, bus, mode, index, time) {
  const step = index % 16;
  const bar = Math.floor(index / 16) % SHARED_CHORDS.length;
  const perform = mode === 'encounter' ? encounter : mode === 'pursuit' ? pursue : explore;
  perform(context, bus, step, bar, time);
}

export function createScore(context, destination) {
  const layers = Object.fromEntries(MODES.map(name => {
    const gain = context.createGain();
    gain.gain.value = 0;
    gain.connect(destination);
    return [name, gain];
  }));
  let active = 'exploration', previous = null, blendUntil = 0, next = 0, index = 0, timer;

  function schedule() {
    const now = context.currentTime;
    if (next < now - GRID) next = now + .04;
    while (next < now + LOOK_AHEAD) {
      scheduleScoreStep(context, layers[active], active, index, next);
      if (previous && next < blendUntil) scheduleScoreStep(context, layers[previous], previous, index, next);
      else previous = null;
      index++;
      next += GRID;
    }
  }

  function update(mode, playing) {
    const time = context.currentTime;
    if (!playing) {
      if (timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
        for (const layer of Object.values(layers)) layer.gain.setTargetAtTime(0, time, .048);
      }
      return;
    }
    if (mode !== active || timer === undefined) {
      previous = mode === active || timer === undefined ? null : active;
      active = mode;
      blendUntil = time + .75;
      for (const name of MODES) layers[name].gain.setTargetAtTime(name === active ? 1 : 0, time, .24);
    }
    if (timer === undefined) {
      next = time + .045;
      timer = setInterval(schedule, 48);
      schedule();
    }
  }
  return { update };
}
