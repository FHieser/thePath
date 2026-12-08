// Noise page — the Fire Born's words, synthesized from scratch with the Web Audio API.
// The dictionary (base sounds, roots, shapes, words) lives in
// the-path-campaign/flavor/fire-born-language/fire-born-noise.yaml.
// This file is only the synth engine: it knows how to voice the six base sounds, and plays a
// word by scheduling its sequence of sounds.
const NOISE_URL = '../the-path-campaign/flavor/fire-born-language/fire-born-noise.yaml';

// How much each play differs from the last (pitch/timing jitter), so words never sound canned.
const VARIATION = 0.5;
// Silence between words when playing a phrase.
const WORD_GAP = 0.45;

// ─── Randomness ──────────────────────────────────────────────────────────────

function mulberry32(seed) {
    return function () {
        seed = (seed + 0x6D2B79F5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const freshRng = () => mulberry32((Math.random() * 4294967296) >>> 0);

// ─── Shared building blocks ──────────────────────────────────────────────────

const noiseCache = new WeakMap();

function noiseBuffer(ctx) {
    let buf = noiseCache.get(ctx);
    if (!buf) {
        const len = ctx.sampleRate * 2;
        buf = ctx.createBuffer(1, len, ctx.sampleRate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
        noiseCache.set(ctx, buf);
    }
    return buf;
}

function noiseSource(ctx, t, dur) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx);
    src.loop = true;
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.05);
    return src;
}

// Attack / hold / release gain envelope, exponential (sounds natural for fading tones).
function envelope(ctx, t, { attack = 0.01, hold = 0, release = 0.3, peak = 1 }) {
    const g = ctx.createGain();
    const p = Math.max(peak, 0.0002);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(p, t + attack);
    g.gain.setValueAtTime(p, t + attack + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + hold + release);
    return g;
}

// Envelope for sustained sounds: fade in, hold, fade out, filling exactly `dur`.
function sustain(ctx, t, dur, peak, { attack = Math.min(0.6, dur * 0.3), release = Math.min(0.9, dur * 0.4) } = {}) {
    return envelope(ctx, t, { attack, hold: Math.max(0, dur - attack - release), release, peak });
}

// The language's shape rule, in volume. Pitch alone is hard to follow (especially in noise),
// but loudness is easy, so `contour` makes direction obvious:
//   contour: in   swells from quiet to full and arrives (Toward)
//   contour: out  starts full and fades off into the distance (Away)
// Without `contour` the sound is steady (sustain with the given defaults). The ramps are
// exponential, so the swell/fade is even to the ear rather than all at one end.
function contourEnv(ctx, t, dur, peak, p, defaults) {
    if (p.contour !== 'in' && p.contour !== 'out') return sustain(ctx, t, dur, peak, defaults);
    const g = ctx.createGain();
    const P = Math.max(peak, 0.0002);
    g.gain.setValueAtTime(0.0001, t);
    if (p.contour === 'in') {
        g.gain.exponentialRampToValueAtTime(P * 0.04, t + 0.05);
        g.gain.exponentialRampToValueAtTime(P, t + dur * 0.88);
    } else {
        g.gain.exponentialRampToValueAtTime(P, t + 0.06);
        g.gain.exponentialRampToValueAtTime(P * 0.02, t + dur * 0.92);
    }
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    return g;
}

function filter(ctx, type, freq, q = 0.7) {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
}

function osc(ctx, type, freq, t, dur) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    o.start(t);
    o.stop(t + dur + 0.05);
    return o;
}

// An oscillator gliding from f to `to` over the sound's length.
function glide(ctx, type, f, to, t, dur) {
    const o = osc(ctx, type, f, t, dur);
    o.frequency.setValueAtTime(f, t);
    if (to !== f) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    return o;
}

// A filter whose center frequency sweeps from `from` to `to` over the sound's length.
function sweepFilter(ctx, type, from, to, q, t, dur) {
    const f = filter(ctx, type, from, q);
    f.frequency.setValueAtTime(from, t);
    if (to !== from) f.frequency.exponentialRampToValueAtTime(to, t + dur);
    return f;
}

function bufferSource(ctx, buf, t) {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.start(t);
    return src;
}

// ─── Fire helpers ──────────────────────────────────────────────────────────────

// A random value between 0 and 1 that wanders smoothly, changing course about `rate` times
// a second. Call it once per sample.
function wander(rnd, sr, rate) {
    const hold = Math.max(1, Math.floor(sr / rate));
    const k = 1 - Math.exp(-2 * Math.PI * rate / sr);
    let v = rnd();
    let target = v;
    let count = 0;
    return () => {
        if (--count <= 0) { target = rnd(); count = hold; }
        v += (target - v) * k;
        return v;
    };
}

// Coefficient of a simple one-pole lowpass at frequency f.
const onePole = (f, sr) => 1 - Math.exp(-2 * Math.PI * f / sr);

function fireBuffer(ctx, dur) {
    const sr = ctx.sampleRate;
    const n = Math.ceil(dur * sr);
    const buf = ctx.createBuffer(1, n, sr);
    return { buf, d: buf.getChannelData(0), n, sr };
}

// ─── The six base sounds ─────────────────────────────────────────────────────
// Each takes (ctx, dest, startTime, params, rnd, pitchJitter) and returns how long it "occupies"
// in the sequence. Params come straight from the YAML; anything left out uses its default.

const SOUNDS = {
    // Things. Deep tones a fraction of a Hz apart, so they beat slowly: felt more than heard.
    lowDrone(ctx, dest, t, p, rnd, pj) {
        const dur = p.dur ?? 3;
        const f = (p.pitch ?? 48) * pj;
        const to = p.to != null ? p.to * pj : f;
        const beat = p.beat ?? 0.7;
        const lp = filter(ctx, 'lowpass', 500);
        [[1, 0, 1], [1, beat, 0.9], [0.5, 0, 0.6], [2, beat * 1.5, 0.4], [3, 0, 0.15]].forEach(([r, off, a]) => {
            const g = ctx.createGain();
            g.gain.value = a;
            glide(ctx, 'sine', f * r + off, to * r + off, t, dur).connect(g).connect(lp);
        });
        lp.connect(contourEnv(ctx, t, dur, (p.gain ?? 1) * 0.3, p)).connect(dest);
        return dur;
    },

    // Life. A fire built from independent layers, so a fire
    // grows by layers joining and dies by layers dropping out, not just by getting louder.
    // Each layer wanders on its own, so two layers together sound like more fire, not a copy.
    //   roar      deep base rumble (`rumble` sets its cutoff, default 250 Hz; `toRumble` ramps it,
    //             so a rising cutoff sounds like the fire opening up)
    //   body      the fuller middle of the fire, flickering faster
    //   tongues   licking flames: a fast flutter in the mid-highs
    //   hiss      faint high sizzle
    //   cracks    timber cracks: rate → toRate (per second), len → toLen (size)
    //   whoosh    the sound of catching: noise whose pitch sweeps up (from → to Hz, default
    //             200 → 2500) between its `in` and `out` (or the end)
    // `layers` maps each layer to a level (0.8) or to { level, in, out, fade, ... }: `in` and
    // `out` are fractions of the sound's length where the layer fades in or out (over `fade`
    // seconds, default 0.6). Layers left out are silent.
    fire(ctx, dest, t, p, rnd) {
        const dur = p.dur ?? 3;
        const L = p.layers || { roar: 1, body: 0.8, cracks: 1 };
        const { buf, d, n, sr } = fireBuffer(ctx, dur);
        const spec = v => (v == null || v === false || v === 0) ? null
            : typeof v === 'number' ? { level: v } : v === true ? { level: 1 } : v;
        // Loudness of a layer at `time` seconds: its level, faded in at `in` and out at `out`.
        const presence = sp => {
            const level = sp.level ?? 1;
            const fade = sp.fade ?? 0.6;
            const tin = (sp.in ?? 0) * dur;
            const tout = sp.out != null ? sp.out * dur : Infinity;
            return time => {
                let g = level;
                if (sp.in) g *= Math.min(1, Math.max(0, (time - tin) / fade));
                if (tout < Infinity) g *= 1 - Math.min(1, Math.max(0, (time - tout) / fade));
                return g;
            };
        };
        const each = (sp, fn) => {
            if (!sp) return;
            const g = presence(sp);
            let gi = 0;
            for (let i = 0; i < n; i++) {
                if (i % 64 === 0) gi = g(i / sr);
                const v = fn(i);
                if (gi) d[i] += v * gi;
            }
        };

        const roar = spec(L.roar);
        if (roar) {
            const surge = wander(rnd, sr, 0.6), fl = wander(rnd, sr, 5);
            const r0 = roar.rumble ?? 250, r1 = roar.toRumble ?? r0;
            let a = onePole(r0, sr);
            let b = 0, lp = 0, i = 0;
            each(roar, () => {
                if (r1 !== r0 && i % 64 === 0) a = onePole(r0 * Math.pow(r1 / r0, i / n), sr);
                i++;
                b = (b + (rnd() * 2 - 1) * 0.05) * 0.995;
                lp += a * (b - lp);
                return lp * 0.8 * (0.35 + surge()) * (0.6 + 0.6 * fl());
            });
        }
        const body = spec(L.body);
        if (body) {
            const surge = wander(rnd, sr, 1.1), fl = wander(rnd, sr, 9);
            const aHi = onePole(900, sr), aLo = onePole(150, sr);
            let hi = 0, lo = 0;
            each(body, () => {
                hi += aHi * ((rnd() * 2 - 1) - hi);
                lo += aLo * (hi - lo);
                return (hi - lo) * 1.6 * (0.4 + 0.6 * fl()) * (0.5 + 0.6 * surge());
            });
        }
        const tongues = spec(L.tongues);
        if (tongues) {
            const surge = wander(rnd, sr, 1.5), flutter = wander(rnd, sr, 14);
            const aHi = onePole(2500, sr), aLo = onePole(800, sr);
            let hi = 0, lo = 0;
            each(tongues, () => {
                hi += aHi * ((rnd() * 2 - 1) - hi);
                lo += aLo * (hi - lo);
                const f = flutter();
                return (hi - lo) * 1.7 * f * f * (0.4 + surge());
            });
        }
        const hiss = spec(L.hiss);
        if (hiss) {
            const fl = wander(rnd, sr, 6);
            const a = onePole(4000, sr);
            let lp = 0;
            each(hiss, () => {
                const w = rnd() * 2 - 1;
                lp += a * (w - lp);
                const f = fl();
                return (w - lp) * 0.25 * f * f;
            });
        }
        const whoosh = spec(L.whoosh);
        if (whoosh) {
            // A state-variable bandpass filter, so its centre can move every sample.
            const f0 = whoosh.from ?? 200, f1 = whoosh.to ?? 2500;
            const t0 = (whoosh.in ?? 0) * dur;
            const t1 = whoosh.out != null ? whoosh.out * dur : dur;
            const damp = 0.7;
            let low = 0, band = 0, i = 0, fc = 0;
            each(whoosh, () => {
                if (i % 32 === 0) {
                    const x = Math.min(1, Math.max(0, (i / sr - t0) / Math.max(t1 - t0, 0.05)));
                    fc = 2 * Math.sin(Math.PI * Math.min(f0 * Math.pow(f1 / f0, x), sr / 6) / sr);
                }
                i++;
                const high = (rnd() * 2 - 1) - low - damp * band;
                band += fc * high;
                low += fc * band;
                return band * 1.2;
            });
        }
        const cracks = spec(L.cracks);
        if (cracks) {
            const g = presence(cracks);
            const r0 = cracks.rate ?? 11, r1 = cracks.toRate ?? r0;
            const l0 = cracks.len ?? 1.5, l1 = cracks.toLen ?? l0;
            const c = new Float32Array(n);
            let time = 0;
            while (true) {
                time += -Math.log(1 - rnd()) / Math.max(r0 + (r1 - r0) * (time / dur), 0.2);
                if (time >= dur) break;
                const y = time / dur;
                const amp = (0.3 + 0.7 * rnd()) * g(time);
                if (amp < 0.001) continue;
                const pos = Math.floor(time * sr);
                const len = Math.max(4, Math.floor((20 + rnd() * 60) * (l0 + (l1 - l0) * y)));
                for (let k = 0; k < len && pos + k < n; k++) c[pos + k] += amp * (rnd() * 2 - 1) * Math.exp(-k / (len * 0.25));
            }
            let prev = 0;
            for (let i = 0; i < n; i++) {
                d[i] += (c[i] - prev) * 0.6; // differencing makes the cracks bright and sharp
                prev = c[i];
            }
        }

        for (let i = 0; i < n; i++) d[i] = Math.tanh(d[i] * 1.5) / 1.5;
        bufferSource(ctx, buf, t)
            .connect(filter(ctx, 'highpass', 40))
            .connect(envelope(ctx, t, { attack: 0.08, hold: Math.max(0, dur - 0.33), release: 0.25, peak: (p.gain ?? 1) * 0.9 }))
            .connect(dest);
        return dur;
    },

    // Mist. Bright, sharp noise, like steam venting; the filter can sweep (pitch → toPitch).
    // A sweep is only audible if the band is narrow: `q` (default 0.8) around 3 makes the
    // noise "whistle" enough that rising and falling can be told apart.
    hiss(ctx, dest, t, p) {
        const dur = p.dur ?? 0.9;
        const from = p.pitch ?? 5000;
        noiseSource(ctx, t, dur)
            .connect(filter(ctx, 'highpass', 1200))
            .connect(sweepFilter(ctx, 'bandpass', from, p.toPitch ?? from, p.q ?? 0.8, t, dur))
            .connect(contourEnv(ctx, t, dur, (p.gain ?? 1) * 0.35 * Math.sqrt(p.q ?? 0.8) / Math.sqrt(0.8), p, {
                attack: p.attack ?? Math.min(0.35, dur * 0.3),
                release: p.release ?? Math.min(0.6, dur * 0.45),
            }))
            .connect(dest);
        return dur;
    },

    // The God. A glassy tone with a slow shimmer (two tones a few Hz apart), slight vibrato, and
    // deeper undertones an octave and two octaves below (`under` scales them; 0 removes them).
    highDrone(ctx, dest, t, p, rnd, pj) {
        const dur = p.dur ?? 3;
        const f = (p.pitch ?? 650) * pj;
        const to = p.to != null ? p.to * pj : f;
        const beat = p.beat ?? 3;
        const under = p.under ?? 1;
        const sum = ctx.createGain();
        const vibDepth = ctx.createGain();
        vibDepth.gain.value = f * 0.003;
        osc(ctx, 'sine', 5 + rnd(), t, dur).connect(vibDepth);
        [[1, 0, 1], [1, beat, 0.7], [1.5, 0, 0.18], [2.01, 0, 0.12],
         [0.5, beat * 0.5, 0.55 * under], [0.25, 0, 0.4 * under]].forEach(([r, off, a]) => {
            if (a <= 0) return;
            const o = glide(ctx, 'sine', f * r + off, to * r + off, t, dur);
            vibDepth.connect(o.frequency);
            const g = ctx.createGain();
            g.gain.value = a;
            o.connect(g).connect(sum);
        });
        sum.connect(contourEnv(ctx, t, dur, (p.gain ?? 1) * 0.09, p)).connect(dest);
        return dur;
    },

    // Motion. A floating, throbbing tone: volume pulses at `rate` (the "wub"), pitch drifts slowly.
    hover(ctx, dest, t, p, rnd, pj) {
        const dur = p.dur ?? 3;
        const f = (p.pitch ?? 180) * pj;
        const to = p.to != null ? p.to * pj : f;
        const rate = p.rate ?? 6;
        const lp = filter(ctx, 'lowpass', 1000, 1);
        const main = glide(ctx, 'triangle', f, to, t, dur);
        const driftDepth = ctx.createGain();
        driftDepth.gain.value = f * 0.04;
        osc(ctx, 'sine', 0.25 + rnd() * 0.2, t, dur).connect(driftDepth).connect(main.frequency);
        main.connect(lp);
        const subGain = ctx.createGain();
        subGain.gain.value = 0.6;
        glide(ctx, 'sine', f * 0.5, to * 0.5, t, dur).connect(subGain).connect(lp);

        const throb = ctx.createGain();
        throb.gain.value = 0.55;
        const lfo = osc(ctx, 'sine', rate, t, dur);
        lfo.frequency.setValueAtTime(rate, t);
        if (p.toRate) lfo.frequency.linearRampToValueAtTime(p.toRate, t + dur);
        const depth = ctx.createGain();
        depth.gain.value = 0.45;
        lfo.connect(depth).connect(throb.gain);

        // `fade: true` is the older spelling of `contour: out`.
        const env = contourEnv(ctx, t, dur, (p.gain ?? 1) * 0.35, p.fade ? { ...p, contour: 'out' } : p);
        lp.connect(throb).connect(env).connect(dest);
        return dur;
    },

    // Tactics. Soft, dark, breathy noise that swells, fades and wavers like breath. Hiss's gentle
    // twin; the filter can sweep (pitch → toPitch) so it can recede or creep in.
    hush(ctx, dest, t, p, rnd) {
        const dur = p.dur ?? 2;
        const from = p.pitch ?? 1600;
        const breath = ctx.createGain();
        breath.gain.value = 0.75;
        const depth = ctx.createGain();
        depth.gain.value = 0.25;
        osc(ctx, 'sine', 0.6 + rnd() * 0.3, t, dur).connect(depth).connect(breath.gain);
        noiseSource(ctx, t, dur)
            .connect(sweepFilter(ctx, 'bandpass', from, p.toPitch ?? from, 0.5, t, dur))
            .connect(filter(ctx, 'lowpass', 3200))
            .connect(breath)
            .connect(contourEnv(ctx, t, dur, (p.gain ?? 1) * 0.5, p, { attack: dur * 0.4, release: dur * 0.6 }))
            .connect(dest);
        return dur;
    },

    rest(ctx, dest, t, p) {
        return p.dur ?? 0.5;
    },
};

// ─── Sequencing ──────────────────────────────────────────────────────────────

// Schedules a word's sequence starting at t0. Returns its length in seconds.
//   (default)  starts after the previous sound ends, plus `gap` (default 0.06, may be negative)
//   with: true starts together with the previous sound
//   at: 1.2    starts 1.2 s after the word begins
function scheduleSequence(ctx, dest, steps, t0, rnd) {
    let prevStart = t0;
    let prevEnd = t0;
    let end = t0;
    for (const step of steps || []) {
        const fn = SOUNDS[step.p];
        if (!fn) {
            console.warn(`Unknown Fire Born sound "${step.p}"`);
            continue;
        }
        let start;
        if (step.at != null) start = t0 + step.at;
        else if (step.with) start = prevStart;
        else start = prevEnd + (step.gap ?? 0.06);
        start = Math.max(start, t0);
        const pitchJitter = 1 + (rnd() - 0.5) * 0.1 * VARIATION;
        const dur = fn(ctx, dest, start, step, rnd, pitchJitter);
        prevStart = start;
        prevEnd = start + dur;
        end = Math.max(end, prevEnd);
    }
    return end - t0;
}

// A dark hall built from decaying noise: it gives the Fire Born their size.
function makeImpulse(ctx, seconds) {
    const sr = ctx.sampleRate;
    const n = Math.floor(sr * seconds);
    const buf = ctx.createBuffer(2, n, sr);
    for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        let lp = 0;
        for (let i = 0; i < n; i++) {
            const x = i / n;
            lp += ((Math.random() * 2 - 1) - lp) * (0.6 - 0.45 * x);
            d[i] = lp * Math.pow(1 - x, 3.5);
        }
    }
    return buf;
}

function buildChain(ctx) {
    const input = ctx.createGain();
    const dry = ctx.createGain();
    const wet = ctx.createGain();
    const verb = ctx.createConvolver();
    const comp = ctx.createDynamicsCompressor();
    const master = ctx.createGain();
    verb.buffer = makeImpulse(ctx, 3.2);
    dry.gain.value = 0.85;
    wet.gain.value = 0.35;
    comp.threshold.value = -20;
    comp.ratio.value = 5;
    comp.attack.value = 0.005;
    comp.release.value = 0.25;
    input.connect(dry).connect(comp);
    input.connect(verb).connect(wet).connect(comp);
    comp.connect(master);
    return { input, master };
}

// ─── Playback ────────────────────────────────────────────────────────────────

const engine = { ctx: null, chain: null, current: null, volume: 0.8 };

function ensureAudio() {
    if (!engine.ctx) {
        engine.ctx = new AudioContext();
        engine.chain = buildChain(engine.ctx);
        engine.chain.master.gain.value = engine.volume;
        engine.chain.master.connect(engine.ctx.destination);
    }
    if (engine.ctx.state === 'suspended') engine.ctx.resume();
    return engine.ctx;
}

function stopAll() {
    const cur = engine.current;
    if (!cur) return;
    engine.current = null;
    clearTimeout(cur.timer);
    cur.bus.gain.setTargetAtTime(0, engine.ctx.currentTime, 0.06);
    setTimeout(() => cur.bus.disconnect(), 500);
    cur.onEnd?.();
}

// Plays one or more words back to back. `onWord(i)` fires as each word starts.
function playWords(words, { onWord, onEnd } = {}) {
    const ctx = ensureAudio();
    stopAll();
    const bus = ctx.createGain();
    bus.connect(engine.chain.input);
    const handle = { bus, timer: null, onEnd };
    engine.current = handle;

    let t = ctx.currentTime + 0.05;
    words.forEach((word, i) => {
        const startAt = t;
        if (onWord) setTimeout(() => engine.current === handle && onWord(i), (startAt - ctx.currentTime) * 1000);
        t += scheduleSequence(ctx, bus, word.sequence, t, freshRng()) + WORD_GAP;
    });
    handle.timer = setTimeout(() => {
        if (engine.current === handle) {
            engine.current = null;
            onEnd?.();
        }
    }, (t - ctx.currentTime + 0.3) * 1000);
}

// ─── Page ────────────────────────────────────────────────────────────────────

const phrase = [];
// Markers ("Past", "?") from the YAML. Their ids are prefixed so they can't clash with words.
let markers = [];
const isMarker = id => id.startsWith('marker:');
let data = {};
let wordsById = {};
let baseSounds = [];
let rootsByName = {};
// Every learnable sound: a base sound's steady form ("Life") or one of its variants
// ("Life: Flaring"). Words name their parts with these keys in the YAML.
let partsByKey = {};
let partKeys = [];
let selectedWord = null;

function buildParts() {
    partsByKey = {};
    partKeys = [];
    baseSounds.forEach(b => {
        const add = (key, label, meaning, sequence) => {
            partsByKey[key] = { key, root: b.root, label, meaning, sound: b.name, sequence };
            partKeys.push(key);
        };
        add(b.root, 'Steady', b.meaning, b.sequence);
        (b.variants || []).forEach(v => add(`${b.root}: ${v.label}`, v.label, v.meaning, v.sequence));
    });
}

const wordParts = word => (word.parts || []).map(k => partsByKey[k]).filter(Boolean);

// ─── Player learning ─────────────────────────────────────────────────────────
// The GM ticks off each sound the players have learned (a Presence Roll, see `learning` in
// the YAML). Words are never ticked themselves: a word is understood once all of its parts
// are learned. Stored in this browser only (localStorage).

const LEARNED_KEY = 'thePath.fireBornNoise.learnedSounds';
const ONLY_KEY = 'thePath.fireBornNoise.onlyUnderstood';
let learned = new Set();
let onlyUnderstood = false;

function loadLearning() {
    try { learned = new Set(JSON.parse(localStorage.getItem(LEARNED_KEY) || '[]')); } catch { learned = new Set(); }
    try { onlyUnderstood = localStorage.getItem(ONLY_KEY) === '1'; } catch { onlyUnderstood = false; }
}

function saveLearning() {
    try {
        localStorage.setItem(LEARNED_KEY, JSON.stringify([...learned]));
        localStorage.setItem(ONLY_KEY, onlyUnderstood ? '1' : '0');
    } catch { /* private window or blocked storage: works for this visit only */ }
}

function learnedCount(word) {
    const parts = wordParts(word);
    return { known: parts.filter(p => learned.has(p.key)).length, total: parts.length };
}

const isUnderstood = word => {
    const { known, total } = learnedCount(word);
    return total > 0 && known === total;
};

// ' understood' / ' partial' / '' — the class a word button gets for how much the players know.
function statusClass(word) {
    const { known, total } = learnedCount(word);
    if (total > 0 && known === total) return ' understood';
    return known > 0 ? ' partial' : '';
}

// ─── Spoken log ──────────────────────────────────────────────────────────────
// Everything played to the players, newest first, so the GM can look back at what was said
// (and whether the players could have understood it). Kept in this browser like the learning.

const LOG_KEY = 'thePath.fireBornNoise.spokenLog';
const LOG_MAX = 40;
let spokenLog = [];

function loadLog() {
    try { spokenLog = JSON.parse(localStorage.getItem(LOG_KEY) || '[]'); } catch { spokenLog = []; }
    if (!Array.isArray(spokenLog)) spokenLog = [];
}

function saveLog() {
    try { localStorage.setItem(LOG_KEY, JSON.stringify(spokenLog)); } catch { /* this visit only */ }
}

function logSpoken(ids) {
    ids = ids.filter(id => wordsById[id]);
    if (!ids.length) return;
    const last = spokenLog[0];
    // Saying the same thing again just counts up, so repeats don't flood the log.
    if (last && last.ids.join('|') === ids.join('|')) {
        last.times = (last.times || 1) + 1;
        last.at = Date.now();
    } else {
        spokenLog.unshift({ ids, at: Date.now(), times: 1 });
        spokenLog.length = Math.min(spokenLog.length, LOG_MAX);
    }
    saveLog();
    renderLog();
}

// ─── Rendering ───────────────────────────────────────────────────────────────

function learnBox(key, withLabel) {
    return `<label class="learn-box" title="Tick when the players have learned this sound">
        <input type="checkbox" data-learn="${escapeAttr(key)}"${learned.has(key) ? ' checked' : ''}>${withLabel ? ' Learned' : ''}
    </label>`;
}

function renderBaseCard(b) {
    const root = rootsByName[b.root];
    const keys = [b.root, ...(b.variants || []).map(v => `${b.root}: ${v.label}`)];
    const lines = keys.map(k => {
        const p = partsByKey[k];
        return `
            <li class="sound-line" data-key="${escapeAttr(k)}">
                ${learnBox(k, false)}
                <button class="line-play" data-part="${escapeAttr(k)}">▶ ${escapeHtml(p.label)}</button>
                <span class="line-meaning">${escapeHtml(p.meaning || '')}</span>
            </li>`;
    }).join('');
    return `
        <article class="base-card" data-root="${escapeAttr(b.root)}">
            <div class="base-head">
                <div>
                    <span class="base-root">${escapeHtml(b.root)}</span>
                    <span class="base-sound-name">${escapeHtml(b.name)}</span>
                </div>
                <span class="base-count" data-count="${escapeAttr(b.root)}"></span>
            </div>
            <p class="base-desc">${escapeHtml(b.description || '')}</p>
            ${root ? `<p class="base-cat">${escapeHtml(root.meaning)}</p>` : ''}
            <ul class="sound-lines">${lines}</ul>
        </article>`;
}

// The Basics: one word per learnable sound, generated from base_sounds so they never drift
// from the base cards. The button name is the first part of the meaning ("Here / this place"
// → "Here"); the full meaning shows in the detail panel.
const BASICS = 'Basics';

function buildBasicWords() {
    return partKeys.map(key => {
        const p = partsByKey[key];
        return {
            id: `sound:${key}`,
            word: (p.meaning || p.label).split(' / ')[0],
            category: BASICS,
            root: p.root,
            note: p.meaning,
            parts: [key],
            sequence: p.sequence,
        };
    });
}

// A word button: ▶ plays it, the name opens its details, + adds it to the phrase.
// Hovering shows its breakdown (data-tip), so the buttons carry aria-labels, not titles.
function renderChip(w) {
    const id = escapeAttr(w.id);
    return `<span class="word-chip" data-chip="${id}" data-tip="${id}">` +
        `<button class="chip-play" data-play="${id}" aria-label="Play">▶</button>` +
        `<button class="chip-name" data-word="${id}" aria-label="Show details">${escapeHtml(w.word)}</button>` +
        `<button class="chip-add" data-add="${id}" aria-label="Add to phrase">+</button>` +
        `</span>`;
}

function renderDictionary(categories, words, basics) {
    const basicRows = baseSounds.map(b => `
        <div class="basic-row">
            <span class="basic-root">${escapeHtml(b.root)}</span>
            <div class="chip-row">${basics.filter(w => w.root === b.root).map(renderChip).join('')}</div>
        </div>`).join('');
    const basicsGroup = `
        <section class="dict-group basics">
            <h3>${BASICS} <span class="dict-sub">— the base meanings, what makes the Fire Born the Fire Born</span></h3>
            ${basicRows}
        </section>`;
    const markerGroup = markers.length ? `
        <section class="dict-group">
            <h3>Markers <span class="dict-sub">— they go at the end of a phrase: Past tells of what happened, ? asks</span></h3>
            <div class="chip-row">${markers.map(renderChip).join('')}</div>
        </section>` : '';
    return basicsGroup + markerGroup + categories.filter(cat => cat !== BASICS).map(cat => {
        const inCat = words.filter(w => w.category === cat);
        if (!inCat.length) return '';
        return `
            <section class="dict-group">
                <h3>${escapeHtml(cat)}</h3>
                <div class="chip-row">${inCat.map(renderChip).join('')}</div>
            </section>`;
    }).join('');
}

function renderDetail() {
    const el = document.getElementById('word-detail');
    const word = wordsById[selectedWord];
    document.body.classList.toggle('detail-open', !!word);
    if (!word) {
        el.innerHTML = '<p class="detail-empty">Click a word in the dictionary to see which sounds it is made of and what each one means.</p>';
        return;
    }
    const parts = wordParts(word);
    const { known, total } = learnedCount(word);
    const all = total > 0 && known === total;
    el.innerHTML = `
        <div class="detail-head">
            <div>
                <p class="detail-cat">${escapeHtml(word.category || '')}</p>
                <h3 class="detail-word">${escapeHtml(word.word)}</h3>
            </div>
            <button class="detail-close" data-close title="Close">×</button>
        </div>
        <div class="detail-actions">
            <button class="noise-btn primary" data-play="${escapeAttr(word.id)}">▶ Play</button>
            <button class="noise-btn" data-add="${escapeAttr(word.id)}">+ Add to phrase</button>
        </div>
        ${word.note ? `<p class="detail-note">${escapeHtml(word.note)}</p>` : ''}
        <p class="detail-status${all ? ' complete' : ''}">${all
            ? '✓ The players understand this word'
            : `${known} of ${total} sound${total === 1 ? '' : 's'} learned`}</p>
        <h4 class="detail-sub">Made of</h4>
        <ol class="detail-parts">${parts.map(p => `
            <li class="detail-part${learned.has(p.key) ? ' known' : ''}">
                <button class="line-play" data-part="${escapeAttr(p.key)}" title="Play this sound">▶</button>
                <div>
                    <div class="part-name"><strong>${escapeHtml(p.root)}</strong> · ${escapeHtml(p.label)} <span class="part-sound">${escapeHtml(p.sound)}</span></div>
                    <div class="part-meaning">${escapeHtml(p.meaning || '')}</div>
                </div>
                ${learnBox(p.key, true)}
            </li>`).join('')}
        </ol>`;
}

function renderLearningRules(l) {
    if (!l) return '';
    document.getElementById('learn-title').textContent = `Learning: ${l.roll} Roll (${l.difficulty})`;
    const rows = (l.outcomes || []).map(o =>
        `<tr class="${/failure with fear/i.test(o.result) ? 'bad' : ''}"><th>${escapeHtml(o.result)}</th><td>${escapeHtml(o.effect)}</td></tr>`).join('');
    return `${l.how ? `<p class="learn-how">${escapeHtml(l.how)}</p>` : ''}<table class="roll-table">${rows}</table>`;
}

// ─── Phrase ──────────────────────────────────────────────────────────────────
// Words come first, then the markers in their YAML order ("Attack · Past · ?").

function trailingMarkersStart() {
    let i = phrase.length;
    while (i > 0 && isMarker(phrase[i - 1])) i--;
    return i;
}

// A marker needs a word to mark, and each marker counts once.
function canAddMarker(id) {
    const start = trailingMarkersStart();
    return start > 0 && !phrase.slice(start).includes(id);
}

function addToPhrase(id) {
    const word = wordsById[id];
    if (!word) return false;
    const start = trailingMarkersStart();
    if (!isMarker(id)) {
        phrase.splice(start, 0, id);
    } else {
        if (!canAddMarker(id)) return false;
        let at = start;
        while (at < phrase.length && wordsById[phrase[at]].order < word.order) at++;
        phrase.splice(at, 0, id);
    }
    renderPhrase();
    return true;
}

function renderPhrase() {
    const bar = document.getElementById('phrase-words');
    bar.innerHTML = phrase.length
        ? phrase.map((id, i) => {
            const w = wordsById[id];
            return `<button class="phrase-chip${isMarker(id) ? ' marker' : ''}${statusClass(w)}" data-remove="${i}" data-tip="${escapeAttr(id)}" aria-label="Remove">${escapeHtml(w.word)} ×</button>`;
        }).join('')
        : '<span class="phrase-empty">Press + on a word to add it here</span>';
    document.getElementById('phrase-play').disabled = !phrase.length;
    document.getElementById('phrase-clear').disabled = !phrase.length;
    document.querySelectorAll('[data-marker]').forEach(btn => { btn.disabled = !canAddMarker(btn.dataset.marker); });
    markPhraseInDictionary();
}

// The words of the phrase light up in the dictionary below (with ×2 when used twice).
function markPhraseInDictionary() {
    const counts = {};
    phrase.forEach(id => { counts[id] = (counts[id] || 0) + 1; });
    document.querySelectorAll('#noise-words .word-chip[data-chip]').forEach(chip => {
        const n = counts[chip.dataset.chip] || 0;
        chip.classList.toggle('in-phrase', n > 0);
        const name = chip.querySelector('.chip-name');
        if (n > 1) name.dataset.times = `×${n}`;
        else delete name.dataset.times;
    });
}

function renderLog() {
    const el = document.getElementById('spoken-log');
    if (!el) return;
    const rows = spokenLog.map((entry, i) => {
        const ids = entry.ids.filter(id => wordsById[id]);
        if (!ids.length) return '';
        const time = new Date(entry.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const words = ids.map(id => {
            const w = wordsById[id];
            return `<span class="log-word${isMarker(id) ? ' marker' : ''}${statusClass(w)}" data-tip="${escapeAttr(id)}">${escapeHtml(w.word)}</span>`;
        }).join('<span class="log-dot">·</span>');
        return `
            <li class="log-entry">
                <span class="log-time">${time}${entry.times > 1 ? ` <span class="log-times">×${entry.times}</span>` : ''}</span>
                <span class="log-words">${words}</span>
                <span class="log-actions">
                    <button class="line-play" data-log-play="${i}" title="Play again">▶</button>
                    <button class="line-play" data-log-load="${i}" title="Put it back in the phrase">↺</button>
                </span>
            </li>`;
    }).join('');
    el.innerHTML = rows || '<li class="log-empty">Nothing said yet. Every word and phrase you play shows up here.</li>';
    document.getElementById('log-clear').disabled = !spokenLog.length;
}

// ─── Hover breakdown ─────────────────────────────────────────────────────────
// Hovering any word (dictionary, phrase, log) shows the sounds it is made of and which of
// them the players know.

let tipFor = null;

function tipHtml(word) {
    const parts = wordParts(word);
    const { known, total } = learnedCount(word);
    const all = total > 0 && known === total;
    const rows = parts.map(p => {
        const k = learned.has(p.key);
        return `<li class="${k ? 'known' : ''}"><span class="tip-mark">${k ? '✓' : '○'}</span>` +
            `<span><strong>${escapeHtml(p.root)}</strong>${p.label === 'Steady' ? '' : ` · ${escapeHtml(p.label)}`}` +
            ` <span class="tip-meaning">${escapeHtml(p.meaning || '')}</span></span></li>`;
    }).join('');
    return `<div class="tip-word">${escapeHtml(word.word)}</div>
        <ul class="tip-parts">${rows}</ul>
        <div class="tip-status${all ? ' complete' : ''}">${all
            ? '✓ The players understand this'
            : `Players know ${known} of ${total} sound${total === 1 ? '' : 's'}`}</div>`;
}

function showTip(el) {
    const word = wordsById[el.dataset.tip];
    const tip = document.getElementById('word-tip');
    if (!word || !tip) return hideTip();
    tipFor = el;
    tip.innerHTML = tipHtml(word);
    tip.hidden = false;
    const r = el.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    let top = r.bottom + 6;
    if (top + t.height > window.innerHeight - 8) top = Math.max(8, r.top - t.height - 6);
    const left = Math.min(Math.max(8, r.left), window.innerWidth - t.width - 8);
    tip.style.top = `${top}px`;
    tip.style.left = `${left}px`;
}

function hideTip() {
    tipFor = null;
    const tip = document.getElementById('word-tip');
    if (tip) tip.hidden = true;
}

function setPlaying(el) {
    document.querySelectorAll('.playing').forEach(n => n.classList.remove('playing'));
    if (el) el.classList.add('playing');
}

// Brings every checkbox, card, chip and the detail panel in line with `learned`.
function updateLearning() {
    document.querySelectorAll('[data-learn]').forEach(box => { box.checked = learned.has(box.dataset.learn); });
    document.querySelectorAll('.sound-line').forEach(line => line.classList.toggle('known', learned.has(line.dataset.key)));
    // Only the root cards (other cards may reuse the card styling).
    document.querySelectorAll('#noise-base .base-card').forEach(card => {
        const lines = card.querySelectorAll('.sound-line');
        const known = card.querySelectorAll('.sound-line.known').length;
        card.classList.toggle('learned', lines.length > 0 && known === lines.length);
        const count = card.querySelector('.base-count');
        if (count) count.textContent = `${known} / ${lines.length} learned`;
    });

    let understood = 0;
    document.querySelectorAll('.word-chip[data-chip]').forEach(chip => {
        const word = wordsById[chip.dataset.chip];
        const { known, total } = learnedCount(word);
        const all = total > 0 && known === total;
        if (all) understood++;
        chip.classList.toggle('understood', all);
        chip.classList.toggle('partial', known > 0 && !all);
        chip.classList.toggle('selected', chip.dataset.chip === selectedWord);
        chip.hidden = onlyUnderstood && !all;
    });
    document.querySelectorAll('.basic-row').forEach(row => {
        row.hidden = !row.querySelector('.word-chip:not([hidden])');
    });
    document.querySelectorAll('.dict-group').forEach(group => {
        group.hidden = !group.querySelector('.word-chip:not([hidden])');
    });

    document.getElementById('only-understood').checked = onlyUnderstood;
    const knownSounds = partKeys.filter(k => learned.has(k)).length;
    document.getElementById('learn-summary').textContent =
        `Players know ${knownSounds} of ${partKeys.length} sounds · understand ${understood} of ${Object.keys(wordsById).length} words`;
    renderDetail();
    renderPhrase();
    renderLog();
    if (tipFor) showTip(tipFor);
}

function render(d) {
    data = d;
    const words = d.words || [];
    rootsByName = Object.fromEntries((d.roots || []).map(r => [r.root, r]));
    baseSounds = d.base_sounds || [];
    buildParts();
    const basics = buildBasicWords();
    wordsById = Object.fromEntries([...basics, ...words].map(w => [w.id, w]));
    // Markers: their own group in the dictionary, and a button each in the phrase bar.
    markers = (d.markers || []).map((m, order) => ({ category: 'Marker', ...m, id: `marker:${m.id}`, order }));
    markers.forEach(m => { wordsById[m.id] = m; });
    document.getElementById('phrase-markers').innerHTML = markers.map(m =>
        `<button class="noise-btn marker-btn" data-marker="${escapeAttr(m.id)}" title="${escapeAttr(m.note || '')}" disabled>${escapeHtml(m.button || m.word)}</button>`).join('');
    [...words, ...markers].forEach(w => (w.parts || []).forEach(k => {
        if (!partsByKey[k]) console.warn(`Word "${w.id}" names unknown sound "${k}"`);
    }));
    const categories = d.categories || [...new Set(words.map(w => w.category))];

    document.getElementById('noise-intro').innerHTML = formatDescription(d.description || '');
    document.getElementById('noise-base').innerHTML = baseSounds.map(renderBaseCard).join('');
    document.getElementById('noise-words').innerHTML = renderDictionary(categories, words, basics);
    document.getElementById('learn-rules').innerHTML = renderLearningRules(d.learning);

    const rootRows = (d.roots || []).map(r => `
        <tr><td><span class="root-chip">${escapeHtml(r.root)}</span></td><td>${escapeHtml(r.sound)}</td><td>${escapeHtml(r.meaning)}</td></tr>`);
    const shapeRows = (d.shapes || []).map(s => `
        <tr><td><span class="root-chip shape">${escapeHtml(s.shape)}</span></td><td>${escapeHtml(s.how)}</td><td>${escapeHtml(s.meaning)}</td></tr>`);
    document.getElementById('noise-roots').innerHTML =
        '<tr><th colspan="3">Roots — one per base sound</th></tr>' + rootRows.join('') +
        '<tr><th colspan="3">Shapes — how a root is said</th></tr>' + shapeRows.join('');

    document.getElementById('noise-sounds').innerHTML = (d.sounds || []).map(s => `
        <div class="sound-row">
            <button class="sound-play" data-sound="${escapeAttr(s.id)}" title="Play with defaults">▶ ${escapeHtml(s.id)}</button>
            <div><p>${escapeHtml(s.description)}</p><p class="sound-params">${escapeHtml(s.params || '')}</p></div>
        </div>`).join('');

    updateLearning();
}

// ─── Events ──────────────────────────────────────────────────────────────────

// Plays `words`, highlighting `el`; pressing the same element again stops it.
// Returns true when it started playing (so the caller can log it).
function toggleSound(el, words) {
    if (el.classList.contains('playing')) { stopAll(); setPlaying(null); return false; }
    setPlaying(el);
    playWords(words, { onEnd: () => setPlaying(null) });
    return true;
}

// Plays a run of words, lighting up each one in `chips()` as it is spoken.
function speak(ids, chips) {
    playWords(ids.map(id => wordsById[id]), {
        onWord: i => setPlaying(chips()[i]),
        onEnd: () => setPlaying(null),
    });
    logSpoken(ids);
}

function wireEvents() {
    document.addEventListener('click', e => {
        const part = e.target.closest('[data-part]');
        if (part) {
            const p = partsByKey[part.dataset.part];
            // A single sound is logged as its Basics word.
            if (p && toggleSound(part, [{ sequence: p.sequence }])) logSpoken([`sound:${p.key}`]);
            return;
        }
        const chip = e.target.closest('[data-word]');
        if (chip) {
            selectedWord = chip.dataset.word;
            updateLearning();
            return;
        }
        const play = e.target.closest('[data-play]');
        if (play) {
            const id = play.dataset.play;
            if (toggleSound(play.closest('.word-chip') || play, [wordsById[id]])) logSpoken([id]);
            return;
        }
        const add = e.target.closest('[data-add]');
        if (add) {
            if (addToPhrase(add.dataset.add)) {
                add.classList.add('added');
                setTimeout(() => add.classList.remove('added'), 500);
            }
            return;
        }
        const marker = e.target.closest('[data-marker]');
        if (marker) {
            addToPhrase(marker.dataset.marker);
            return;
        }
        const logPlay = e.target.closest('[data-log-play]');
        if (logPlay) {
            const entry = spokenLog[Number(logPlay.dataset.logPlay)];
            if (entry) speak(entry.ids.filter(id => wordsById[id]), () => document.querySelectorAll('#spoken-log .log-entry:first-child .log-word'));
            return;
        }
        const logLoad = e.target.closest('[data-log-load]');
        if (logLoad) {
            const entry = spokenLog[Number(logLoad.dataset.logLoad)];
            if (entry) {
                phrase.length = 0;
                phrase.push(...entry.ids.filter(id => wordsById[id]));
                renderPhrase();
            }
            return;
        }
        if (e.target.closest('[data-close]')) {
            selectedWord = null;
            updateLearning();
            return;
        }
        const remove = e.target.closest('[data-remove]');
        if (remove) {
            phrase.splice(Number(remove.dataset.remove), 1);
            renderPhrase();
            return;
        }
        const sound = e.target.closest('[data-sound]');
        if (sound) toggleSound(sound, [{ sequence: [{ p: sound.dataset.sound }] }]);
    });

    document.addEventListener('change', e => {
        const box = e.target.closest('[data-learn]');
        if (box) {
            if (box.checked) learned.add(box.dataset.learn);
            else learned.delete(box.dataset.learn);
        } else if (e.target.id === 'only-understood') {
            onlyUnderstood = e.target.checked;
        } else return;
        saveLearning();
        updateLearning();
    });

    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && selectedWord) {
            selectedWord = null;
            updateLearning();
        }
    });

    document.getElementById('learn-reset').addEventListener('click', () => {
        if (!learned.size || !confirm('Forget every sound the players have learned?')) return;
        learned.clear();
        saveLearning();
        updateLearning();
    });

    // Hover breakdown. Leaving a word hides it; anything that re-renders the word under the
    // pointer (removing it from the phrase, ticking a sound) refreshes or hides it.
    document.addEventListener('mouseover', e => {
        const el = e.target.closest('[data-tip]');
        if (!el) { if (tipFor) hideTip(); return; }
        if (el !== tipFor) showTip(el);
    });
    document.addEventListener('click', () => {
        if (tipFor && !tipFor.isConnected) hideTip();
    });
    window.addEventListener('scroll', () => { if (tipFor) hideTip(); }, { passive: true, capture: true });

    document.getElementById('phrase-play').addEventListener('click', () => {
        speak([...phrase], () => document.querySelectorAll('.phrase-chip'));
    });
    document.getElementById('log-clear').addEventListener('click', () => {
        if (!spokenLog.length || !confirm('Clear the log of everything said?')) return;
        spokenLog = [];
        saveLog();
        renderLog();
    });
    document.getElementById('phrase-clear').addEventListener('click', () => {
        phrase.length = 0;
        renderPhrase();
    });
    document.getElementById('stop-all').addEventListener('click', () => {
        stopAll();
        setPlaying(null);
    });
    document.getElementById('volume').addEventListener('input', e => {
        engine.volume = Number(e.target.value);
        if (engine.chain) engine.chain.master.gain.setTargetAtTime(engine.volume, engine.ctx.currentTime, 0.05);
    });

    // The side panel sticks just below the phrase bar, whose height changes as words are added.
    const bar = document.getElementById('phrase-bar');
    const syncBarHeight = () => document.documentElement.style.setProperty('--phrase-h', `${bar.offsetHeight}px`);
    if (window.ResizeObserver) new ResizeObserver(syncBarHeight).observe(bar);
    syncBarHeight();
}

document.addEventListener('DOMContentLoaded', async () => {
    loadLearning();
    loadLog();
    wireEvents();
    try {
        const response = await fetch(NOISE_URL);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        render(jsyaml.load(await response.text()));
    } catch (error) {
        console.error('Failed to load Fire Born noise:', error);
        document.getElementById('noise-words').innerHTML =
            `<p class="error">Error loading the Fire Born dictionary: ${escapeHtml(error.message || String(error))}. ` +
            'If you just updated the page, try a hard reload (Ctrl+F5).</p>';
    }
});
