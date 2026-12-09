# Starwake sound effects

Recorded effects made with ElevenLabs sound effects (model `eleven_text_to_sound_v3`) on 2026-12-09.
Each one is a modern remake of the synthesized sound the game already played for that moment, so
it keeps that sound's length, pitch movement and role. The synthesized versions stay in
`js/core/audio.js` as the fallback, and Settings > Sound > Effects style (or `?sfx=synth`) switches
back to them.

How each file is played (level, longest ring time, fade, pitch spread) is set in
`js/core/samples.js`. `tools/sfx-sim.mjs` (part of `npm test`) checks that every file listed there
exists and is an MP3.

| File | Plays for | Prompt |
| --- | --- | --- |
| laser.mp3 | `laser` | Short sci-fi blaster pew, a quick pitch drop from high to low with a soft square-wave buzz, a round sine body and a tiny click at the start, about a tenth of a second |
| laser-hit.mp3 | `laserHit` | Tiny bright laser impact tick, a very short high metallic zap with a fizzy spark, under a tenth of a second |
| hull-hit.mp3 | `hullHit` | Short crunchy hull hit, a low thud that drops in pitch with a dark crunch and a few small metal crackles, about a quarter of a second |
| shield-hit.mp3 | `shieldHit` | Soft energy shield hit, a quick shimmering chime of bright electric tones with an airy fizz, gentle not harsh, about a quarter of a second |
| explosion.mp3 | `explosion` | Punchy small ship explosion, a sharp crack, a deep sub thump and crunchy debris crackle with a short rumbling tail, about one second |
| demolition.mp3 | `demolition` | Racing ship wrecked in a crash, a huge low crunch with a ringing metal shriek and scattered metal debris clanks, about one and a half seconds |
| boost-start.mp3 | `boostStart` (also drift boosts) | Quick boost whoosh rising in pitch, a synth thruster swell sweeping up from low to high, about a third of a second |
| wall-hit.mp3 | `wall` (wall hits and scrapes) | Small ship bumping and scraping a metal wall, a short low thud with a brief metallic scrape, about a quarter of a second |
| pass-by.mp3 | `passBy` | Fast small ship whizzing past close by, a short doppler whoosh with an engine buzz that drops in pitch as it passes, about half a second |
| sonic-boom.mp3 | `sonicBoom` | Sonic boom, a sharp double crack with a deep thump and a short rolling low rumble, about one and a half seconds |
| missile-launch.mp3 | `missileLaunch` | Small missile launch, a low ignition pop then a rising whoosh and a short rocket roar that falls away, about half a second |
| boost-pad.mp3 | `boostPad` | Speed boost pad pickup, a quick bright upward zing with an electric sparkle, about a fifth of a second |

Every prompt ends with: "modern game sound effect, clean and polished, dry, no reverb".

## Licence

Generated on a paid ElevenLabs plan, which includes a commercial licence. ElevenLabs' sound
effects terms allow the output to be used in games and other productions, but not sold, licensed
or shared on its own or as part of a sound, sample or effects library. These files are for use
in Starwake only; please don't reuse them as a standalone sound pack.
