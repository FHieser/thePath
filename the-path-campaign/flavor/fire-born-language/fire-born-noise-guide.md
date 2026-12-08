# Fire Born Noise — Guide

_How to make new Fire Born words, and how the sounds are synthesized._

The dictionary lives in [`fire-born-noise.yaml`](./fire-born-noise.yaml). The webapp's **Noise** page (`path-webapp/noise.html`, under Flavor) reads it and plays every word live. There are no audio files: each word is built from six base sounds the moment you press play. To add or change a word, edit the YAML and reload the page.

---

## Part 1 — Flavor: what a Fire Born word should feel like

### Who is speaking

The Fire Born were divine servants, built to carry out a god's will. They refused to abandon him when he was imprisoned, and were bound to their braziers as punishment. Thousands of years of that have made them alien. They no longer fully understand mortal language, and mortals do not understand them.

Their speech is not a voice. It is the sound of what they are: the drone of something vast, the brazier crackling, steam, and a hush. Everything they say is built from six sounds.

### Everything vs. Nothing

The cosmology pits **Fire Born = Everything (sound, presence)** against **Mist Born = Nothing (silence, absence)**. Lean into it:

- Fire Born words **fill the air**. Drones hang, fire roars and cracks.
- The Mist root is the **hiss**: water hitting a brazier. When a Fire Born names the mist, it makes the sound of itself being smothered. To them, the mist and danger are one and the same thing.
- **Flame (Life) against hiss (Mist)** is the core opposition of the language. Death is the two together: a fire sinking into embers, doused by a hiss.

### Six roots, one per sound

Each base sound is one root with its own category. Every word is one root on its own or a combination of them.

| Base sound | Root | Use it for |
|---|---|---|
| Low Drone | **Things** | Objects and places, here and there, the deep |
| Fire | **Life** | We, the Fire Born, being alive, strength and weakness |
| Hiss | **Mist** | The mist, the Mist Born, danger, threat, foes |
| High Drone | **The God** | The god, holy things and artifacts (the same word), prayer, asking |
| Hovering | **Motion** | Coming and going |
| Hushing | **Tactics** | Waiting, hiding, quiet, holding position |

A high tone is holy and a low tone is mundane: a relic is a high drone, an ordinary object a low one. Tactics is the one root players might guess straight away, because "shh" means "quiet" to humans too. That's intended: it gives them a foothold.

### Three shapes

A root can be said in different shapes. The shape changes the meaning:

| Shape | How | Meaning |
|---|---|---|
| **Toward** | The sound rises in pitch **and swells in**, like something arriving | Approach, here, positive, a question |
| **Away** | The sound falls in pitch **and fades off**, like something leaving | Departure, there, negative |
| **Repeated** | The sound is said two or three times | Urgency, emphasis |

Hello and Bye are the clearest example: both are Life + Things, said Toward ("alive, here": the drone rises, the fire builds) or Away ("alive, there": the drone sinks, the fire settles).

### Each root in its shapes

Every base sound has a steady form and three variants on the Noise page, and each one is a word of its own. Rising and falling follow the Toward/Away shapes. The other variants change the root's intensity (deeper, sparser, faster, darker) and carry their own meaning.

| Root | Variant | Meaning |
|---|---|---|
| **Things** | Steady | Thing / object / something |
| | Rising | Here / this place / near |
| | Falling | There / that place / far |
| | Deeper | Below / underground / the deep |
| **Life** | Steady | We / the Fire Born / alive |
| | Flaring | Strong / burning bright |
| | Dying | Weak / fading / hurt |
| | Sparse | A spark: small / few / young |
| **Mist** | Steady | The mist / danger |
| | Rising | The mist is coming / a threat approaches |
| | Falling | The mist withdraws / the threat is gone |
| | Bursts | Danger now! / alarm |
| **The God** | Steady | Holy / artifact |
| | Rising | Prayer / asking (What?) |
| | Falling | Defiled / destroyed |
| | Higher | The God himself |
| **Motion** | Steady | Moving / travel |
| | Coming | Come / approach / toward us |
| | Going | Go / leave / away from us |
| | Fast | Hurry / charge / flee |
| **Tactics** | Steady | Careful / a plan |
| | Twice, slow | Wait / hold position |
| | Sinking | Hide / stay unseen |
| | Repeated | Quiet! / be still |

The Noise page's dictionary starts with these 24 as its **Basics** section, one word per sound, generated straight from `base_sounds` (the button name is the first part of the meaning). So don't add a word under `words` that is just one base sound; it would duplicate a Basics word. `words` is for combinations.

These are stored in the YAML under `base_sounds`: `meaning:` on the base sound for the steady form, and `meaning:` on each variant. When you add a variant, give it a meaning too.

**Yes and No are combination words.** Each is an evaluation plus a direction:

- **Yes** = Life flaring + Motion coming: "I burn bright, it comes to me."
- **No** = Mist + Motion going: "Mist, away."

**Pitch alone is not enough.** Players struggle to hear whether a hiss or a hover is rising or falling. So every Toward sound also gets louder and every Away sound fades off, the way something sounds when it comes closer or moves away. Within one root, variants should differ in **rhythm or volume shape** (one long sound, two slow ones, three quick ones, one that sinks away), not in small changes of length or color. Tactics shows this: Steady is one hush, Wait is two slow ones, Hide sinks and fades, Quiet! is three quick ones.

### Teaching it to the players

Each of the 24 sounds (every root's steady form and its three variants) is learned on its own. Words are never learned directly: a word is understood once the players know every sound it's made of.

**Learning roll.** When the players try to learn the noise, one of them makes a **Presence Roll (15)**. They learn sounds they have heard, usually the ones they were just trying to work out:

| Result | Effect |
|---|---|
| Critical Success | They learn 3 sounds |
| Success with Hope | They learn 2 sounds |
| Success with Fear | They learn 1 sound |
| Failure with Hope | They learn nothing |
| Failure with Fear | They offend the Fire Born |

The rule lives under `learning` in the YAML, and the Noise page shows it in its side panel.

**On the page.** Each sound on a base card has a checkbox: tick it when the players learn that sound. In the dictionary, words the players understand turn green, and partly learned words get a dashed border. Click a word to see in the side panel which sounds it's made of, what each one means and which ones the players know; you can tick sounds there too. **Only show words the players understand** narrows the dictionary to those words, which is useful at the table. The ticks are saved in your browser, so they survive reloads but don't carry over to another device.

### Building a new word

1. **Decide which roots the meaning touches.** Usually one or two, three at most.
2. **Decide the shape.** Is it toward, away, urgent, or neutral (steady)?
3. **Let one root lead.** Make it the loudest, or put it first. Three equal roots sound like mush.

**Example: "Carrier".** A carrier is a thing (Things) that holds a living flame (Life) and walks (Motion). So: a low drone with fire on top and a slow hover underneath. Its parts are `["Things", "Life", "Motion"]`.

**Example: "Ambush".** Hiding (Tactics), then danger (Mist) coming at someone. So: a dark hush, then a hiss rising in pitch (Toward). Its parts are `["Tactics: Sinking", "Mist: Rising"]`.

**Example: "Mortals".** Small flames (Life, sparse), many of them. So: a kindling spark, said three times. Its parts are `["Life: Sparse"]`; the repetition is in the sequence.

### Rules of thumb

1. **Never translate at the table.** The players hear only the noise. Their understanding should come from repetition and the roots, not from you.
2. **Keep words short:** about 1 to 3 seconds. Phrases are built by chaining words in the phrase bar. Long words make phrases tiring.
3. **One meaning, one sound.** Don't let a root drift. If Hiss means Mist, never use it for something friendly, or the players can't learn it.
4. **The shape carries the most meaning.** If you're unsure how a word should sound, decide first whether it's toward or away.
5. **Their god has a word of his own.** "The God himself" (the highest drone) means only the imprisoned god they serve. Every other god or divine thing is just **Holy**: the imprisoning gods (Jailers), the Ancestor, the devil. Never use "The God himself" for anyone else.
6. **Holy, but defiled.** Things from the holy realm that went wrong, like the devil and everything from Starfall, are Holy + Defiled. The Fire Born dislike them.

### Using it in play

- Use the **phrase bar** for conversation: queue words with **+**, then press **Speak**. "Marauders · Here · Hide" is a whole message.
- **Markers** go at the end of a phrase and change what the whole phrase means. Each one has a button in the phrase bar and a chip in the dictionary's Markers group. They live under `markers` in the YAML. However you add them, they always come after the words, in YAML order, and each marker can be used once:
  - **Past** is a short Going hover, "gone". "Attack · Past" is "They attacked". For the Fire Born, time moves away from them.
  - **?** is a short rising Prayer. "Relic · ?" is "Is that a relic?" For the Fire Born, asking is a kind of prayer.
  - Both together: "Attack · Past · ?" is "Did they attack?"
- **Hover** over any word, whether in the dictionary, the phrase or the log, to see the sounds it is made of. Each sound is ticked if the players know it.
- While you build a phrase, its words **light up in the dictionary** (with ×2 if a word is used twice).
- The **Spoken** log at the end of the page records everything you play, newest first, along with how much of it the players could understand. ▶ says an entry again, and ↺ puts it back in the phrase. The log is stored in this browser.
- The Fire Born talk through their flame as well. Describe the brazier brightening toward allies and dimming toward threats while the sound plays. Together, the sound and the flame are all the players get.
- When players start guessing roots correctly, let them. Their sense of slowly understanding is the payoff.

---

## Part 2 — How the synthesis works

All sound is made in the browser with the **Web Audio API**: oscillators (pure tones), noise, filters and volume envelopes, connected together. The engine is `path-webapp/js/noise.js`. You don't need to read it to make words, but knowing what each sound does helps when tuning parameters.

### Low Drone (`lowDrone`): Things

Several deep tones (around 48 Hz by default) plus an octave below and a couple of harmonics above. The trick is **beating**: two of the tones sit a fraction of a Hz apart (`beat`), so they drift in and out of step and the volume swells and dips slowly. A single pure tone sounds electronic; a beating pair sounds like a presence in the room. `pitch` → `to` glides it up (Toward) or down (Away).

### Fire (`fire`): Life

A fire built from **layers**, each with its own movement, so that a growing fire sounds like more fire, not just a louder one:

| Layer | Sound |
|---|---|
| `roar` | The deep base rumble. `rumble` sets how dark it is (default 250 Hz); `toRumble` lets it brighten or darken while it plays |
| `body` | The fuller middle of the fire, flickering faster |
| `tongues` | Licking flames: a fast flutter in the mid-highs |
| `hiss` | A faint high sizzle |
| `cracks` | Timber cracks: `rate` → `toRate` per second, `len` → `toLen` for their size |
| `whoosh` | The sound of a fire catching: noise whose pitch sweeps up (`from` → `to`, default 200 → 2,500 Hz) |

Each layer is a level (`body: 0.4`) or `{ level, in, out, fade }`, where `in` and `out` are the points (as a fraction of the sound's length) where the layer fades in or out. Layers left out are silent. The four ways of saying Life are four layer recipes:

- **Steady (We):** roar, a little body, a few cracks. A fire at rest.
- **Flaring (Strong):** a big whoosh, then every layer at once, and a burst of cracks that settles into a blaze.
- **Dying (Weak):** the tongues drop out first, then the body, then the roar, leaving tiny ember ticks and a faint sizzle.
- **Sparse (Spark):** no roar at all: quick small ticks and a faint sizzle, like kindling.

Copy a recipe from the base card in the YAML when a word needs one of them.

### Hiss (`hiss`): Mist

Bright noise (random static) through a filter that keeps only the high, sharp part, around 5,000 to 9,000 Hz. The filter can sweep (`pitch` → `toPitch`): sweeping up sounds like pressure building, sweeping down like steam letting off. `attack` and `release` set how fast it fades in and out. Short values give a sharp hiss; long values give a soft swell.

### High Drone (`highDrone`): The God

A glassy tone (650 Hz by default) with a second tone a few Hz away for a shimmer, a slight vibrato (the pitch wavers about five times a second), and two **undertones** an octave and two octaves below. The undertones blend in as part of one sound, giving it body instead of a thin whistle. `under: 0` removes them for a purer, higher tone.

### Hovering (`hover`): Motion

A soft mid tone (180 Hz by default) whose volume pulses on and off at `rate` times per second, the "wub-wub", while its pitch drifts slowly. Slow rates feel like floating; fast rates feel like something charging. `rate` → `toRate` makes the throb speed up (pulling you along) or slow down. `fade: true` lets it drift away into silence.

### Hushing (`hush`): Tactics

The same noise as the hiss, but filtered much lower and softer (around 1,600 Hz), with a slow swell in and out and a gentle wavering in volume, like breath. Lower `pitch` makes it darker. `pitch` → `toPitch` makes it creep in or recede. Hiss and hush are deliberately twins: the same material, one sharp and one gentle, for Mist and Tactics. Keep Tactics words soft and slow and Mist words sharp so the two stay apart.

### The room

Every word goes through a reverb (an echo built from decaying noise, so it sounds like a dark hall) and a compressor that keeps loud words from clipping. Each play also shifts pitch slightly at random, so the same word never sounds exactly the same twice. That's what keeps it feeling alive rather than recorded.

---

## Part 3 — Writing a word in the YAML

```yaml
- id: carrier                    # unique, kebab-case
  word: Carrier                  # shown on the button
  category: Things               # must match one of `categories`
  parts: ["Things", "Life", "Motion"]  # the sounds it is made of (see below)
  note: Optional GM note shown under the word.
  sequence:
    - { p: lowDrone, pitch: 44, dur: 2.5 }
    - { p: fire, dur: 2.5, layers: { roar: 1, body: 0.4, cracks: { rate: 5 } }, gain: 0.7, with: true }
    - { p: hover, dur: 2.5, pitch: 160, rate: 2, gain: 0.6, with: true }
```

`parts` lists the learnable sounds the word is made of: a root on its own for its steady form (`"Life"`), or root and variant label (`"Life: Flaring"`), exactly as they appear on the base cards. The side panel uses it to explain the word, and the learning tracker uses it to decide whether the players understand the word. List each sound once, even if the word repeats it.

Each step in `sequence` names a sound (`p`) plus any parameters. The full parameter list for each sound is in the YAML under `sounds`. Leave a parameter out to use its default.

**Timing:**

| Key | Meaning |
|---|---|
| _(nothing)_ | Starts right after the previous sound ends |
| `gap: 0.2` | Waits 0.2 s after the previous sound. A negative gap overlaps it |
| `with: true` | Starts at the same moment as the previous sound |
| `at: 1.0` | Starts 1.0 s after the word begins, regardless of what came before |

**Saying a root in a shape:**

| Shape | How to write it |
|---|---|
| Toward | Drones and hover: `to` higher than `pitch`. Hiss and hush: `toPitch` higher (hiss also `q: 3`). Add `contour: in`. Fire: layers joining (`in`) and a `whoosh` |
| Away | The same, but lower, with `contour: out` |
| Repeated | The same step two or three times, with a small `gap` |

**Tuning tips:**

- **Too quiet or too loud?** Change `gain` (1 is the default; 0.5 is half).
- **Low drone inaudible?** It's very deep. Raise `pitch` toward 60, or listen on headphones; phone and laptop speakers barely play it.
- **High drone too piercing?** Lower `pitch`, or keep `under` at 1 for more body.
- **Hiss too abrupt?** Raise `attack` and `release`.
- **Hover too wobbly?** Lower `rate`.
- Each base sound and its variants can be played at the top of the Noise page. Start there to hear what a sound does before using it in a word.
