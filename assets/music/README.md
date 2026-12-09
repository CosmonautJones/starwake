# Starwake music

Two recorded tracks made with ElevenLabs Music on 2026-12-09 (flow "Starwake music test"). They
replace the synthesized menu and race music. The synthesized tracks stay in `js/core/audio.js` as
the fallback, and Settings > Sound > Music style (or `?music=synth`) switches back to them.

| File | Plays | Length | Notes |
| --- | --- | --- | --- |
| menu-theme.mp3 | menus, results | 90 s | Loops whole with a 4 s crossfade |
| race-track.mp3 | races and battles | 120 s, 140 BPM | Loops on whole bars with a 1.2 s crossfade; muffled under the countdown, opens on Go |

How each file is played (level, tempo, crossfade) is set in `js/core/music.js`.
`tools/music-sim.mjs` (part of `npm test`) checks that every file listed there is documented here
and, once committed, is an MP3 under 4 MB.

Loading never touches a frame: the menu theme downloads at boot and decodes when the audio
unlocks, the race track downloads after that, and a race start waits for it alongside the shader
warm-up. A file that is missing or fails to decode is skipped and the synthesized track plays.
