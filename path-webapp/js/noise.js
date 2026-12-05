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

// ─── Fire helpers (for the fire candidates) ──────────────────────────────────

// Intensity and loudness curves shared by the fire candidates.
function fireCurves(p) {
    const dying = !!p.dying;
    const flaring = !!p.flaring;
    const i0 = p.intensity ?? (flaring ? 0.15 : 1);
    const i1 = p.toIntensity ?? (flaring ? 2 : dying ? 0.08 : i0);
    const g0 = p.gain ?? 1;
    const g1 = p.toGain ?? (dying ? g0 * 0.3 : flaring ? g0 * 1.6 : g0);
    return { I: y => i0 + (i1 - i0) * y, G: y => g0 + (g1 - g0) * y };
}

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

// Brings every candidate to the same loudness (so they compare fairly), softly limits the
// peaks, and plays it.
function playFire(ctx, dest, t, buf, d, dur, p) {
    let sum = 0;
    for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
    const rms = Math.sqrt(sum / d.length) || 1e-9;
    const scale = 0.16 * (p.level ?? 1) / rms;
    for (let i = 0; i < d.length; i++) d[i] = Math.tanh(d[i] * scale);
    bufferSource(ctx, buf, t)
        .connect(filter(ctx, 'highpass', 40))
        .connect(envelope(ctx, t, { attack: 0.08, hold: Math.max(0, dur - 0.33), release: 0.25, peak: 0.7 }))
        .connect(dest);
    return dur;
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

    // Life. A fire in three layers, rendered sample by sample:
    //   1. lapping: low rumbling noise with a slow random flicker (the body of the fire),
    //   2. crackles: short noise bursts through a resonator at a random pitch, so each pop
    //      rings like splitting wood instead of sounding like static,
    //   3. a faint bright hiss riding the same flicker.
    // Everything can ramp over the sound: density → toDensity (pops per second), gain → toGain,
    // size → toSize (bigger = lower, longer, more big pops), body → toBody (lapping level),
    // tone → toTone (brightness). `dying: true` thins, quietens, shrinks and dulls it.
    crackle(ctx, dest, t, p, rnd) {
        const dur = p.dur ?? 1.2;
        const dying = !!p.dying;
        const ramp = (a, b) => y => a + (b - a) * y;
        const density = ramp(p.density ?? 20, p.toDensity ?? (dying ? (p.density ?? 20) * 0.1 : p.density ?? 20));
        const gain = ramp(p.gain ?? 1, p.toGain ?? (dying ? (p.gain ?? 1) * 0.3 : p.gain ?? 1));
        const size = ramp(p.size ?? 1, p.toSize ?? (dying ? (p.size ?? 1) * 0.4 : p.size ?? 1));
        const body = ramp(p.body ?? 0.35, p.toBody ?? (dying ? (p.body ?? 0.35) * 0.15 : p.body ?? 0.35));
        const tone0 = p.tone ?? 14000;
        const tone1 = p.toTone ?? (dying ? 1600 : tone0);

        const sr = ctx.sampleRate;
        const n = Math.ceil(dur * sr);
        const buf = ctx.createBuffer(1, n, sr);
        const d = buf.getChannelData(0);

        // 1 + 3. Lapping and hiss, sharing one flicker.
        const aLap = 1 - Math.exp(-2 * Math.PI * 320 / sr);
        const aHiss = 1 - Math.exp(-2 * Math.PI * 3000 / sr);
        let lp1 = 0, lp2 = 0, hl = 0, flick = 0.5, target = 0.5;
        const flickRate = 1 - Math.exp(-1 / (0.04 * sr));
        for (let i = 0; i < n; i++) {
            if (i % 1024 === 0) target = 0.25 + 0.75 * rnd();
            flick += (target - flick) * flickRate;
            const w = rnd() * 2 - 1;
            lp1 += aLap * (w - lp1);
            lp2 += aLap * (lp1 - lp2);
            hl += aHiss * (w - hl);
            const y = i / n;
            const level = body(y) * gain(y);
            d[i] = level * (lp2 * 5 * flick + (w - hl) * 0.15 * flick * flick);
        }

        // 2. Crackles: resonated noise bursts, placed by asking "how long until the next one?".
        const pop = new Float32Array(Math.ceil(0.15 * sr));
        let time = 0;
        while (true) {
            time += -Math.log(1 - rnd()) / Math.max(density(time / dur), 0.5);
            if (time >= dur) break;
            const y = time / dur;
            const sz = Math.max(size(y), 0.1);
            const big = rnd() < Math.min(0.6, 0.12 * sz);
            const freq = (big ? 250 + rnd() * 1100 : 1400 + rnd() * 5000) / Math.sqrt(sz);
            const decay = (big ? 0.005 + rnd() * 0.012 : 0.0007 + rnd() * 0.0025) * Math.sqrt(sz);
            const amp = (big ? 1 : 0.55) * (0.3 + 0.7 * rnd() * rnd()) * gain(y);
            const r = Math.exp(-1 / (decay * sr));
            const c = 2 * r * Math.cos(2 * Math.PI * Math.min(freq, sr * 0.45) / sr);
            const exLen = big ? 40 + Math.floor(rnd() * 80) : 4 + Math.floor(rnd() * 12);
            const len = Math.min(pop.length, Math.ceil(decay * sr * 7) + exLen);
            let y1 = 0, y2 = 0, peak = 1e-9;
            for (let k = 0; k < len; k++) {
                const x = k < exLen ? (rnd() * 2 - 1) * (1 - k / exLen) : 0;
                const out = x + c * y1 - r * r * y2;
                y2 = y1;
                y1 = out;
                pop[k] = out;
                peak = Math.max(peak, Math.abs(out));
            }
            const pos = Math.floor(time * sr);
            const scale = amp / peak;
            for (let k = 0; k < len && pos + k < n; k++) d[pos + k] += pop[k] * scale;
        }

        bufferSource(ctx, buf, t)
            .connect(filter(ctx, 'highpass', p.highpass ?? 70))
            .connect(sweepFilter(ctx, 'lowpass', tone0, tone1, 0.7, t, dur))
            .connect(envelope(ctx, t, { attack: 0.08, hold: Math.max(0, dur - 0.3), release: 0.22, peak: 0.6 }))
            .connect(dest);
        return dur;
    },

    // ── Fire candidates (temporary) ── four other ways to make fire, to compare with `crackle`.
    // Each takes dur, gain → toGain, intensity → toIntensity (how big the fire is) and the
    // shortcuts `flaring: true` / `dying: true`.

    // B · Torch: a band of noise whose loudness flutters fast and surges slowly, like a flame
    // tearing in the wind, over a low rumble. The band gets brighter as the fire grows.
    fireTorch(ctx, dest, t, p, rnd) {
        const dur = p.dur ?? 3;
        const { I, G } = fireCurves(p);
        const { buf, d, n, sr } = fireBuffer(ctx, dur);
        const flutter = wander(rnd, sr, 14);
        const surge = wander(rnd, sr, 1.3);
        const aHp = onePole(220, sr);
        const aRum = onePole(110, sr);
        let lp = 0, hp = 0, rum = 0;
        for (let i = 0; i < n; i++) {
            const y = i / n;
            const inten = Math.max(I(y), 0.02);
            const w = rnd() * 2 - 1;
            lp += onePole(500 + 900 * Math.min(inten, 2.5), sr) * (w - lp);
            hp += aHp * (lp - hp);
            rum += aRum * (w - rum);
            const f = flutter();
            const s = surge();
            d[i] = G(y) * ((lp - hp) * (0.25 + 1.5 * f * f) * (0.5 + 0.7 * s) * Math.sqrt(inten) + rum * 3 * s * inten);
        }
        return playFire(ctx, dest, t, buf, d, dur, p);
    },

    // C · Bonfire roar: deep "brown" noise (a random walk, so it rumbles rather than hisses)
    // with slow surges and a flicker, plus a scattering of sharp cracks on top.
    // Tunable (defaults = the original roar):
    //   rumble 380      cutoff of the roar in Hz: lower = deeper and darker; toRumble ramps it
    //                   (rising = the fire opens up, falling = it sinks into embers)
    //   roar 1          loudness of the roar itself (low = mostly cracks)
    //   surgeRate 0.8   how often the roar swells (per second); surgeDepth 1 how much
    //   flickRate 7     the faster flicker on top
    //   cracks 4        cracks per second at full size; crackLen 1 (longer = bigger, duller);
    //                   crackLevel 1.5 (how loud they are against the roar)
    //   lap 0           mid-range "tongues": a band of noise that flutters fast, like flames licking
    //   hiss 0          a high sizzle layer riding the flicker
    fireRoar(ctx, dest, t, p, rnd) {
        const dur = p.dur ?? 3;
        const { I, G } = fireCurves(p);
        const { buf, d, n, sr } = fireBuffer(ctx, dur);
        const crackRate = p.cracks ?? 4;
        const crackLen = p.crackLen ?? 1;
        const crackLevel = p.crackLevel ?? 1.5;
        const lapLevel = p.lap ?? 0;
        const hissLevel = p.hiss ?? 0;
        const surgeDepth = p.surgeDepth ?? 1;

        const crack = new Float32Array(n);
        let time = 0;
        while (true) {
            time += -Math.log(1 - rnd()) / Math.max(crackRate * I(time / dur), 0.3);
            if (time >= dur) break;
            const pos = Math.floor(time * sr);
            const len = Math.floor((20 + rnd() * 60) * crackLen);
            const amp = 0.3 + 0.7 * rnd();
            for (let k = 0; k < len && pos + k < n; k++) crack[pos + k] += amp * (rnd() * 2 - 1) * Math.exp(-k / (len * 0.25));
        }

        const surge = wander(rnd, sr, p.surgeRate ?? 0.8);
        const flick = wander(rnd, sr, p.flickRate ?? 7);
        const flutter = wander(rnd, sr, 13);
        const rumble0 = p.rumble ?? 380;
        const rumble1 = p.toRumble ?? rumble0;
        const roarLevel = p.roar ?? 1;
        let aLp = onePole(rumble0, sr);
        const aLapLo = onePole(300, sr);
        const aLapHi = onePole(1400, sr);
        const aHiss = onePole(3500, sr);
        let brown = 0, lp = 0, prev = 0, lapLo = 0, lapHi = 0, hl = 0;
        for (let i = 0; i < n; i++) {
            const y = i / n;
            const inten = Math.max(I(y), 0.02);
            const w = rnd() * 2 - 1;
            brown = (brown + w * 0.05) * 0.995;
            if (rumble1 !== rumble0 && i % 64 === 0) aLp = onePole(rumble0 * Math.pow(rumble1 / rumble0, y), sr);
            lp += aLp * (brown - lp);
            const c = crack[i] - prev; // differencing makes the cracks bright and sharp
            prev = crack[i];
            const s = surge();
            const fl = flick();
            let v = lp * 6 * roarLevel * (0.35 + surgeDepth * s) * (0.6 + 0.6 * fl) * Math.pow(inten, 0.8) + c * crackLevel * inten;
            if (lapLevel) {
                lapHi += aLapHi * (w - lapHi);
                lapLo += aLapLo * (lapHi - lapLo);
                const f = flutter();
                v += (lapHi - lapLo) * lapLevel * 12 * f * f * (0.4 + s) * inten;
            }
            if (hissLevel) {
                hl += aHiss * (w - hl);
                v += (w - hl) * hissLevel * 2 * fl * fl * inten;
            }
            d[i] = G(y) * v;
        }
        return playFire(ctx, dest, t, buf, d, dur, p);
    },

    // D · Sizzle: granular synthesis. Hundreds of tiny grains of noise (1-6 ms) per second,
    // brightened, give the frying hiss of sap boiling out of wood; occasional bigger pops and a
    // soft low body underneath.
    fireSizzle(ctx, dest, t, p, rnd) {
        const dur = p.dur ?? 3;
        const { I, G } = fireCurves(p);
        const { buf, d, n, sr } = fireBuffer(ctx, dur);
        let time = 0;
        while (true) {
            time += -Math.log(1 - rnd()) / Math.max(260 * I(time / dur), 5);
            if (time >= dur) break;
            const y = time / dur;
            const pos = Math.floor(time * sr);
            const pop = rnd() < 0.02;
            const len = Math.floor(sr * (pop ? 0.003 + rnd() * 0.005 : 0.001 + rnd() * 0.005));
            const amp = (pop ? 3 : rnd() * rnd()) * G(y);
            for (let k = 0; k < len && pos + k < n; k++) {
                d[pos + k] += amp * (rnd() * 2 - 1) * Math.sin(Math.PI * k / len);
            }
        }
        for (let i = n - 1; i > 0; i--) d[i] -= d[i - 1]; // brighten: first difference
        const aBody = onePole(300, sr);
        const flick = wander(rnd, sr, 5);
        let body = 0;
        for (let i = 0; i < n; i++) {
            const y = i / n;
            body += aBody * ((rnd() * 2 - 1) - body);
            d[i] += body * 4 * flick() * Math.max(I(y), 0.02) * G(y);
        }
        return playFire(ctx, dest, t, buf, d, dur, p);
    },

    // E · Log fire: crackles come in clusters (a log spits several snaps at once, then rests).
    // Each snap is a single sharp spike with a tiny noisy tail; sometimes a bigger, duller crack.
    // A soft flickering bed sits underneath.
    fireLog(ctx, dest, t, p, rnd) {
        const dur = p.dur ?? 3;
        const { I, G } = fireCurves(p);
        const { buf, d, n, sr } = fireBuffer(ctx, dur);
        const aBed = onePole(700, sr);
        const flick = wander(rnd, sr, 5);
        let bed = 0;
        for (let i = 0; i < n; i++) {
            const y = i / n;
            bed += aBed * ((rnd() * 2 - 1) - bed);
            d[i] = bed * 0.6 * (0.3 + flick()) * Math.max(I(y), 0.05) * G(y);
        }
        let time = 0;
        while (true) {
            time += -Math.log(1 - rnd()) / Math.max(1.2 * I(time / dur) + 0.3, 0.3);
            if (time >= dur) break;
            const y = time / dur;
            const inten = Math.max(I(y), 0.05);
            const count = 2 + Math.floor(rnd() * 10 * Math.min(inten, 1.5));
            let at = time;
            for (let c = 0; c < count && at < dur; c++) {
                const pos = Math.floor(at * sr);
                const amp = (0.3 + 0.7 * rnd()) * G(y);
                if (rnd() < 0.15) {
                    // a bigger, duller crack: a longer burst, smoothed
                    const len = 150 + Math.floor(rnd() * 250);
                    let s = 0;
                    for (let k = 0; k < len && pos + k < n; k++) {
                        s += 0.3 * ((rnd() * 2 - 1) - s);
                        d[pos + k] += amp * 2.5 * s * Math.exp(-k / (len * 0.3));
                    }
                } else {
                    d[pos] += amp * (rnd() < 0.5 ? -1 : 1);
                    const len = 10 + Math.floor(rnd() * 60);
                    for (let k = 1; k < len && pos + k < n; k++) d[pos + k] += amp * 0.5 * (rnd() * 2 - 1) * Math.exp(-k / (len * 0.3));
                }
                at += 0.004 + rnd() * 0.05;
            }
        }
        return playFire(ctx, dest, t, buf, d, dur, p);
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
function renderChip(w) {
    const id = escapeAttr(w.id);
    return `<span class="word-chip" data-chip="${id}">` +
        `<button class="chip-play" data-play="${id}" title="Play">▶</button>` +
        `<button class="chip-name" data-word="${id}" title="Show details">${escapeHtml(w.word)}</button>` +
        `<button class="chip-add" data-add="${id}" title="Add to phrase">+</button>` +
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
    return basicsGroup + categories.filter(cat => cat !== BASICS).map(cat => {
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

function renderPhrase() {
    const bar = document.getElementById('phrase-words');
    bar.innerHTML = phrase.length
        ? phrase.map((id, i) => `<button class="phrase-chip" data-remove="${i}" title="Remove">${escapeHtml(wordsById[id].word)} ×</button>`).join('')
        : '<span class="phrase-empty">Select a word and press "+ Add to phrase"</span>';
    document.getElementById('phrase-play').disabled = !phrase.length;
    document.getElementById('phrase-clear').disabled = !phrase.length;
}

function setPlaying(el) {
    document.querySelectorAll('.playing').forEach(n => n.classList.remove('playing'));
    if (el) el.classList.add('playing');
}

// Brings every checkbox, card, chip and the detail panel in line with `learned`.
function updateLearning() {
    document.querySelectorAll('[data-learn]').forEach(box => { box.checked = learned.has(box.dataset.learn); });
    document.querySelectorAll('.sound-line').forEach(line => line.classList.toggle('known', learned.has(line.dataset.key)));
    // Only the root cards: other cards (like the temporary fire picks) reuse the card styling.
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
}

function render(d) {
    data = d;
    const words = d.words || [];
    rootsByName = Object.fromEntries((d.roots || []).map(r => [r.root, r]));
    baseSounds = d.base_sounds || [];
    buildParts();
    const basics = buildBasicWords();
    wordsById = Object.fromEntries([...basics, ...words].map(w => [w.id, w]));
    words.forEach(w => (w.parts || []).forEach(k => {
        if (!partsByKey[k]) console.warn(`Word "${w.id}" names unknown sound "${k}"`);
    }));
    const categories = d.categories || [...new Set(words.map(w => w.category))];

    document.getElementById('noise-intro').innerHTML = formatDescription(d.description || '');
    const fire = d.fire_modes || [];
    const fireSection = document.getElementById('fire-pick-section');
    if (fireSection) fireSection.hidden = !fire.length;
    if (fireSection) document.getElementById('fire-pick').innerHTML = fire.map((m, i) => `
        <article class="base-card fire-card">
            <div class="base-head">
                <span class="base-root">${escapeHtml(m.mode)}</span>
                <span class="base-count">${escapeHtml(m.meaning || '')}</span>
            </div>
            <ul class="fire-options">${(m.options || []).map((o, j) => `
                <li class="fire-option">
                    <button class="line-play" data-fire="${i}" data-option="${j}">▶ ${escapeHtml(o.name)}</button>
                    <span class="line-meaning">${escapeHtml(o.description || '')}</span>
                </li>`).join('')}
            </ul>
        </article>`).join('');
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

    renderPhrase();
    updateLearning();
}

// ─── Events ──────────────────────────────────────────────────────────────────

// Plays `sequence`, highlighting `el`; pressing the same element again stops it.
function toggleSound(el, words) {
    if (el.classList.contains('playing')) { stopAll(); setPlaying(null); return; }
    setPlaying(el);
    playWords(words, { onEnd: () => setPlaying(null) });
}

function wireEvents() {
    document.addEventListener('click', e => {
        const part = e.target.closest('[data-part]');
        if (part) {
            const p = partsByKey[part.dataset.part];
            if (p) toggleSound(part, [{ sequence: p.sequence }]);
            return;
        }
        const fire = e.target.closest('[data-fire]');
        if (fire) {
            const o = (data.fire_modes || [])[Number(fire.dataset.fire)]?.options?.[Number(fire.dataset.option)];
            if (o) toggleSound(fire, [{ sequence: o.sequence }]);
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
            toggleSound(play.closest('.word-chip') || play, [wordsById[play.dataset.play]]);
            return;
        }
        const add = e.target.closest('[data-add]');
        if (add) {
            phrase.push(add.dataset.add);
            renderPhrase();
            add.classList.add('added');
            setTimeout(() => add.classList.remove('added'), 500);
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

    document.getElementById('phrase-play').addEventListener('click', () => {
        const chips = () => document.querySelectorAll('.phrase-chip');
        playWords(phrase.map(id => wordsById[id]), {
            onWord: i => setPlaying(chips()[i]),
            onEnd: () => setPlaying(null),
        });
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
