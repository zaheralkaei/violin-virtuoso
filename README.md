# Violin Virtuoso

Open a violin score and watch a 3D violinist play it. The app works out a fingering (string, finger, position) and a bowing (direction, how much bow, which string level) for every note. It then plays the piece with sound, a moving score cursor, and close-up cameras on the fingerboard and the bow.

**Try it live: [violin-virtuoso.netlify.app](https://violin-virtuoso.netlify.app)**

**Idea: Zaher Alkaei.** Give violin students a teacher's-eye view of any piece: which string, which finger and which part of the bow to use for every note, played by a 3D violinist they can watch from every angle.

**A learning aid, not a teacher.** Violin Virtuoso is made to support students in their practice and between lessons. It does not replace a qualified violin teacher.

Free software under the GNU GPL v3 (see `LICENSE`). The in-app **?** page is the full user guide.

## What it does

- **Import** MusicXML (`.musicxml`, `.xml`, compressed `.mxl`) exported from MuseScore, Sibelius, Dorico, Finale and others. Repeats and 1st/2nd endings are played out in full.
- **Fingering** with the open-source engine from [knoguchi/violin-fingering](https://github.com/knoguchi/violin-fingering) (Viterbi dynamic programming over string, finger and position). Fingerings already written in the score are kept.
- **Levels**: Beginner (1st position, open strings preferred), Intermediate (up to 3rd position), Advanced (full range).
- **Bowing**: slurs are one bow, written bow marks are kept, otherwise strokes alternate, and pickups start up-bow. These rules come from yonah_ag's [Down and Up Bow Tracker](https://musescore.org/en/node/364096), rewritten here. The app adds bow distribution (how much bow each stroke uses, with retakes in rests), contact point and speed from dynamics, and flags for strokes that run out of bow or long downbeats that land on an up-bow.
- **3D player**: the left hand is solved with inverse kinematics. Fingertips land where each note sounds on the string, lower fingers stay down, and shifts glide. Each finger curls the way a real one does (its middle and end joints bend together), free fingers hover close over the strings, and the bow hand holds the stick in a classic bow hold. The posture follows teaching guidance and photos of players: the violin rests on the collarbone pointing about 45 degrees to the left, the head turns onto the chin rest, the left elbow hangs under the instrument and swings further under it for the lower strings, the right elbow stays low on the E string and rises for the G string, and the shoulder follows the arm forward at the tip. The palms are shaped from the wrist to the actual row of knuckles, with the ball of the thumb. The bow arm follows the stroke, the contact point and the string level.
- **Cameras**: Fingerboard, Bow, Full, Player's eye and Free orbit, plus a split view and an auto-director. Scroll or use + and − to zoom.
- **Teaching aids**: a fingering map (the fingerboard from above, with the note played, fingers held down and the next note), a bow meter (frog to tip, the part of the bow each stroke uses, direction, contact point), one colour per finger everywhere (0 open white, 1 blue, 2 green, 3 amber, 4 red), finger rings on the fingertips, string names on the fingerboard, the sounding string lit, and the next finger shown as a ghost. On a large screen the fingering map, bow meter and note details live in the side panel, so nothing covers the 3D view; on a phone they float, compact, over it.
- **Model**: a carved, arched violin with spruce and flamed-maple textures, purfling, f-holes, a swept scroll, pegs, fine tuner, chin rest and shoulder rest; a bow with tapered stick, frog, winding and hatchet head; a player whose jaw rests on the chin rest. All built in code, lit with soft studio reflections.
- **Practise**: tempo from 25% to 150% without changing pitch, A–B loop, metronome, and note-by-note stepping (← and →).
- **Edit**: change any note's string, finger or bow direction, or pick one of the suggested alternatives. The rest of the phrase is re-planned around your change.
- **Sound**: a physical model of the bowed violin (AudioWorklet), one waveguide string per violin string, driven by a stick-slip bow. Slurs join without re-attack, bow changes articulate, shifts slide, fingered notes get vibrato and open strings do not, dynamics change bow speed and contact point, long notes swell slightly within the stroke, vibrato joins a moment after the note starts at a speed that varies from note to note, and pizzicato is plucked. Notes ring on briefly when the bow leaves the string, and idle open strings ring in sympathy when a note matches one of their harmonics, as on a real violin. A modelled violin-body resonance and a small room follow. After J. O. Smith's waveguide bowed string and the STK Bowed instrument (Cook and Scavone). A simple oscillator voice remains as a fallback.
- **Export** the score with fingerings, position numerals, string numbers and bow marks as MusicXML, ready to open in MuseScore.

## Run it

```bash
git clone --recursive https://github.com/zaheralkaei/violin-virtuoso
cd violin-virtuoso
npm install
npm run dev        # http://localhost:5173
npm test           # app tests
npm run test:core  # the fingering engine's own tests
npm run build      # static site in dist/, host anywhere
```

If you cloned without `--recursive`, run `git submodule update --init` to fetch the fingering engine.

## How it is built

| Folder | What it does |
| --- | --- |
| `src/score` | MusicXML parser, repeat expansion and tie merging (`musicxml.ts`); writes marks back into MusicXML (`annotate.ts`) |
| `src/engines` | Fingering adapter around the vendored engine, bowing engine, and timeline builder. Runs in a Web Worker |
| `src/pose` | `PoseSolver.solve(t)`: violin geometry, hand shapes, finger FABRIK, two-bone arm IK, bow placement. A pure function of time |
| `src/render` | three.js models built in code (`models.ts`), procedural wood and floor textures (`textures.ts`), camera rigs, split view and overlays (`stage.ts`) |
| `src/audio` | Bowed-string model (`bowed-worklet.js`), instrument and body/room chain (`instrument.ts`), and the master clock (`engine.ts`) |
| `src/ui` | Score view (OpenSheetMusicDisplay), fingering map and bow meter (`hud.ts`), styles; `src/main.ts` wires it together |
| `vendor/violin-fingering` | The fingering engine, as a git submodule, unchanged. A Vite plugin serves it as an ES module |
| `tools/make-samples.mjs` | Generates the bundled public-domain sample pieces |

Everything downstream reads one object, the Performance Timeline (`src/engines/types.ts`). Saved changes are stored per piece in the browser.

## Known limits

- One violin part and one voice at a time (double stops and chords are supported). Grace notes are skipped.
- D.C. and D.S. jumps are not expanded yet; repeat barlines and voltas are.
- The sound is a physical model, not recorded samples; there is no automatic phrasing or rubato.
- The player is stylised. There is no vibrato motion and no body sway.
- Computer fingerings are a starting point: check them with a teacher.

## Disclaimer

- The fingerings, bowings, hand positions and movements shown are computer-generated **suggestions**. They may not suit a particular player, level or piece, and the 3D violinist is a simplified model, not an exact guide to posture or technique.
- Practising with poor posture, too much tension, too long without breaks, or with movements that do not fit your body **can lead to strain and injury**. If you feel pain, numbness or tingling, stop and get advice.
- **Always check your playing with a professional violin teacher**, and follow their advice over this app's.
- Violin Virtuoso is provided **as is**, for learning and information, **without any warranty**. Its authors and contributors accept no responsibility or liability for any injury, loss or damage resulting from its use. Use it at your own risk. (See also sections 15 and 16 of the GNU GPL v3.)

## Credits

- Idea: Zaher Alkaei.
- Fingering engine: Kenji Noguchi, [violin-fingering](https://github.com/knoguchi/violin-fingering), GPL-3.0.
- Bowing rules: after yonah_ag's Down and Up Bow Tracker for MuseScore (rules reimplemented; no code copied).
- Score rendering: [OpenSheetMusicDisplay](https://github.com/opensheetmusicdisplay/opensheetmusicdisplay), BSD-3-Clause.
- 3D: [three.js](https://threejs.org), MIT.
