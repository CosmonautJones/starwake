# Starwake

Space racing and dogfighting in the browser. Build a craft in the hangar, then race it down glowing wormholes or take it into an open arena battle, against AI pilots or other players.

Built with plain ES modules and [Three.js](https://threejs.org) (vendored, no build step).

## Run it

```bash
npm install     # installs `ws` (relay server) and three (already vendored in /vendor)
npm start       # serves the game and the multiplayer relay
```

Open the address it prints (default http://localhost:8080). `PORT=9000 npm start` changes the port.

Any static file server also works (`npx serve .`, `python3 -m http.server`). Single-player and same-browser multiplayer run fine that way; online multiplayer needs `npm start` or a hosted relay (see Hosting the relay). Opening `index.html` straight from disk (`file://`) won't work, because browsers block ES modules there.

You need a browser with WebGL 2: current Chrome, Edge, Firefox or Safari with hardware acceleration on.

## Playing

Starwake has two modes:

- **Wormhole race** (the main game): fly a glowing tunnel that snakes through space, and cross the line first. The tunnel wall keeps you on course — scraping it costs a little speed but never stops you — so there's no getting lost. Amber **boost gates** float inside the tube, off-centre; flying through them refills boost (consecutive gates refill more), and missing one costs nothing. Asteroids, cargo pods, mines and pillars sit inside the tunnel to dodge or blast.
- **Battle**: a free-roam deathmatch in an open arena around a station, wrecks and rock fields, either free-for-all or Blue versus Red teams (no friendly fire). First to the kill target wins, or whoever has the most kills when time runs out. A soft field pushes you back if you stray outside the arena.

Both modes can carry **hazards** (Off, Light, Normal or Heavy): drifting plasmoids that burn anyone who touches them, and the Vesk, an alien drone faction that ambushes everyone and drops pickups when shot down.

**On a phone**, turn it sideways. A thumb stick appears wherever your left thumb lands and steers; buttons on the right are Boost, Drift, Fire, Missile and Dodge, and throttle is automatic. Tilt steering is optional. Taps anywhere else never steer: with no thumb on the stick the ship flies straight (`npm test` checks this in `tools/touch-sim.mjs`).

### Racing feel

Ships handle like Rocket League cars in a pod-race tunnel:

- **Boost pads**: small amber diamonds near the middle of the tube give a sip of boost; three big glowing orbs per lap sit out near the wall and fill the tank. The risky line pays. Pads come back after a few seconds, and every racer has their own, so nobody can deny them.
- **Supersonic**: hold boost at full speed and the ship goes supersonic, with a sonic trail, streaks and a louder engine.
- **Demolitions**: hit a rival head-on while supersonic and they're wrecked and respawn a little behind. Slower hits are **bumps** that shove both ships apart.
- **Dodge**: a quick sideways barrel roll that also knocks away incoming lasers, with a short cooldown.
- **Near misses** with rocks and rivals top up your boost.
- Setbacks stay short: stuns are capped and you can't be stun-locked, and respawns never put you ahead of where you were.
- Fewer wrecks: in a race at most two AI shoot at the same racer, weapons hit a bit softer than in battles, shields come back sooner, and for 8 seconds after a respawn the AI leave you alone and anything that does hit you hits at half strength.
- **Music that follows the race**: the soundtrack starts sparse on the grid and rises into Go, then builds as you speed up, boost, go supersonic or close on a rival. Lead the race and a melody joins in; on the last lap the key lifts and a lead line kicks in; crossing the line plays a short fanfare.
- **Set-pieces**: on the final lap of Shatterfield and Rift Forks, the broken freighter outside the tube goes critical as you close on it: a warning beacon, charges down the hull, then the reactor blows with a shockwave and the hulk tumbles away burning. On Corona Run and Helix Braid, the station you thread fires a fireworks salute that spirals on down the tube ahead of you. Each plays off your own ship, so everyone gets the show.
- **Wall sparks**: grind the tunnel wall and sparks pour off the contact point, for every ship. **Big boost pads** hit with a shockwave ring, a flash and a punch of speed.

### Ghosts and replays

- **Ghosts**: in solo races a translucent ghost flies with you. Ghost in race setup picks which: **Best lap** (the default) is your fastest lap on the course, which restarts at the line every lap whatever the lap count; **Best race** is your fastest whole race on that course and lap count. Under the lap counter the HUD shows how far ahead (green) or behind (orange) of it you are.
- **Ghost links**: after a race, **Copy ghost link** (**Share** on a phone) makes a link to your best lap on that course. Whoever opens it gets a "Ghost challenge" card on the title screen and races your lap as a time trial, with your craft as the ghost, and the results say who was faster. The whole ghost travels inside the link's `#ghost=` part (about 6 KB for a 40-second lap, compressed), so no server is involved and nothing is uploaded; links are checked before use and a broken one is simply refused.
- **Finish replay**: when you cross the line you get a short slow-motion replay from a few camera angles. Press any key, click or press a controller button to skip it.
- **Highlights**: demolitions, supersonic near misses and photo finishes are saved as you race. Choose **Watch highlights** on the results screen.
- In single-player, demolishing a rival briefly slows time. Reduce motion turns this off and plays replays at normal speed.

### Medals and pilot rank

Every course has bronze, silver and gold target times, scaled to the number of laps. Earn them in solo races; set Opponents to **Time trial** to race just the clock. Beat gold and a secret fourth medal appears. Races and battles earn XP toward ten pilot ranks, from Cadet to Starwake ace. New ranks and medals unlock extra hangar parts, paint finishes (metallic, pearl, chrome, iridescent) and boost trail styles; locked items show what they need, and you can preview them in the hangar. Progress is saved in this browser only and never affects multiplayer.

| Action | Keyboard + mouse | Controller |
| --- | --- | --- |
| Steer | Move the mouse (or arrow keys) | Left stick |
| Thrust | W | RT |
| Brake / reverse | S | LT |
| Roll | A D (or Q E) | Right stick |
| Fire lasers | Left click (or F) | RB |
| Fire missile | Right click (or G) | LB |
| Boost | Space or Shift | A |
| Dodge | Double-tap A/D (or Q/E), or X | B |
| Back on track (race) | R | Y |
| Switch camera | C | Back |
| Pause | Esc or P | Start |

- **Mouse flight**: the ship turns toward the reticle, and the further it is from the centre, the harder you turn. The small circle shows where your nose points. The first click in a match captures the mouse (Esc releases it); you can turn that off in Settings, along with sensitivity and invert.
- **Track assist** (races): when the reticle is near the centre, the ship eases its nose down the tunnel and levels its wings by itself, and if you end up facing backwards it turns you round. Steer and you're in full control again. Pick Off, Light, Normal or Strong in Race setup. If you're facing the wrong way for a few seconds anyway, you're put back on the line facing forwards.
- **Assists**, set in Settings, each Off to Strong:
  - **Aim assist** snaps lasers onto rivals near the reticle, locks missiles on automatically when a rival is in range, and shows a lead marker where to shoot.
  - **Flight assist** steers you round rocks and mines, keeps your wings level, and eases you onto your target in a dogfight.
  - **Track assist** (races) follows the tunnel when the mouse is centred.
- **Lasers** alternate barrels and fire where the reticle points. They build heat, and overheating locks them out briefly.
- **Missiles**: when the lock ring closes on a rival, right-click. Locked missiles home in, but they're slow enough to outturn or dodge, and they lose the lock if the target gets outside their seeker. Without a lock they fly straight. You start with three and carry up to four.
- **Shields and hull**: shields absorb damage and recharge after a few seconds. When hull reaches zero your ship explodes. In a race you respawn on the line a little behind where you were; in a battle you respawn at the arena spawn point farthest from your rivals, briefly invulnerable.
- **Breakables**: asteroids, ice, crystals, cargo pods and satellites can be shot (or rammed) apart. They drop boost, missiles or shield repairs. Mines explode when hit or touched. Broken objects return after about 30 seconds.

### Courses and arenas

| Wormhole | Difficulty | Character |
| --- | --- | --- |
| Corona Run | Easy | A wide tube of long arcs past a ringed gas giant, narrowing through an orbital station, which fires a salute on the final lap |
| Shatterfield | Medium | Asteroids drifting through the tunnel around a broken freighter, whose reactor blows as you pass it on the final lap |
| Ice Veil | Hard | A narrow tube of tight vertical turns, ice shards and a minefield |
| Rift Forks | Medium | Rock spines split the tube three times: a wide safe channel, or a tight one with a big boost pad and mines, past a freighter that blows on the final lap |
| Helix Braid | Hard | The tube doubles back and twists a full turn round itself a few metres apart: rivals flash past on the other side of the wall, and a final-lap salute at the station |
| Daily run | Varies | A new wormhole every day (UTC), generated from the date: the same course for everyone |

| Arena | Character |
| --- | --- |
| Drift Yard | A salvage yard round a derelict station: long sightlines, rock clusters for cover |
| Glacier Halo | Frozen shards and a minefield near an ice moon: tight and full of ambushes |

### Hangar

Pick a body (Dart, Arrow, Hauler, Glider, Hoverbike), then wings, engines, fins and cockpit, and paint the hull, trim and glow. Each part shifts six ratings: top speed, acceleration, handling (turn rate), grip (how quickly your velocity follows the nose), boost and armor. Mass is the trade-off: heavy craft turn and accelerate slower but carry more hull and shrug off collisions. The stat panel shows changes against the design you started from.

**Finish** and **Trail** change the paint finish and your boost trail; other players see them. The five presets are read-only. Editing one saves your changes as a new craft. Your designs, settings and personal bests are saved in the browser's localStorage.

## Multiplayer

Choose **Multiplayer**, then host or join with a 4-letter room code. The host picks the mode (wormhole race or battle), the course or arena, laps or kill target and time limit, and how many AI pilots or bots join. Players ready up, and the host starts the match. Everyone sees each other's names and craft in the lobby and in the match. Results are agreed by the host, and the host can take everyone back to the lobby for another round.

There are two connection modes, and both really connect players:

1. **This browser**: a `BroadcastChannel` links Starwake tabs and windows open in the same browser on one computer. It needs no server, so it's handy for testing and side-by-side play.
2. **Online**: play anyone over the internet through the WebSocket relay in `server/server.mjs`. `npm start` runs the game with a relay at `/relay`, so players who open your server's address can host and join by room code. In the lobby, **Copy invite link** gives friends a link that joins the room directly, and the lobby and race list show each player's ping to the host.

### Hosting the relay

To host the relay on its own (for a static copy of the game, like the one on travisjohnjones.com), deploy it to Render with the included `render.yaml` blueprint (New → Blueprint → this repo), or build the `Dockerfile` on Fly.io or Railway. Then point the game at it: set `RELAY_URL` in `js/config.js` of the hosted copy (for example `wss://starwake-relay.onrender.com/relay`), and allow `wss://` and `https://` for that host in the site's `connect-src`. A `?relay=wss://…` URL parameter or the Server field in the Online menu also work.

Relay env vars: `PORT`, `HOST`, `RELAY_ONLY` (serve only `/healthz` and `/relay`), `ALLOWED_ORIGINS` (comma-separated origins, hosts or `*.domain`; defaults to localhost and travisjohnjones.com), `MAX_ROOMS` (500), `MAX_PEERS` (8), `MAX_MSG_BYTES` (64 KiB), `MSG_RATE`/`MSG_BURST` (200/400 per second), `PING_MS` (25000). `GET /healthz` reports status. A free Render service sleeps after about 15 idle minutes, so the first player may wait up to a minute while it wakes; the game says so.

How it works: each player simulates their own ship and sends compact state snapshots 20 times a second. Remote ships are drawn 110 ms in the past with interpolation. Shots, missiles, broken objects and pickups travel as small game events. Whoever fires decides whether a shot hit, and the victim's game applies the damage. The host simulates the AI pilots and owns the lobby, the end of a battle and the final results. Every client builds the same course or arena layout from its id, so object ids match everywhere. Countdowns are pinned to a shared start moment, so everyone gets GO together.

Limits, stated plainly: there is no anti-cheat, because clients are trusted to report their own position and hits. There's no matchmaking or lobby browser, only room codes. The relay doesn't persist anything.

### Adding another backend

Networking is isolated in `js/net/`:

- `online.js`: relay URL resolution (user setting → `?relay=` → `RELAY_URL` → same host when served by the relay → localhost in development) and invite links.
- `transport.js`: a `Transport` base class (`open(room)`, `send(msg, to?)`, `close()`, events `message` / `peer-joined` / `peer-left` / `closed`) plus the `BroadcastTransport` and `WsTransport` implementations.
- `session.js`: `NetSession`, the lobby and race protocol. It runs on top of any `Transport`.

To use WebRTC, a hosted service (Ably, Pusher, PartyKit, etc.) or your own server, write a new `Transport` subclass and choose it in `NetSession`'s constructor. The game code only talks to `NetSession`.

## Project layout

```
index.html            page shell + import map
css/style.css         all interface styling
js/main.js            app shell: renderer, bloom, stage switching, game loop
js/config.js          deployment settings (RELAY_URL)
js/core/              util, storage, input (mouse, keyboard, gamepad), synthesized audio and adaptive
                      music, race feel (music cues + rumble), career (medals, ranks, unlocks)
js/craft/             part catalog + stat model, procedural craft meshes
js/flight/            courses + arenas, ship physics, world (breakables, pickups, collisions), weapons,
                      player assists, boost pads, hazards (plasmoids, Vesk), race AI + battle AI,
                      match controller, daily course generator + shared course checks, ghosts, replays
js/space/             sky + planets, wormhole tunnel, procedural asteroids, props (stations, wrecks…),
                      effects, debris, speed effects, wall sparks, split-lane dividers, ghost hologram,
                      hazard visuals
js/world/             engine trails/sparks, hangar stage
js/ui/                screens (menus, lobby, results), hangar editor, HUD
js/net/               transports + multiplayer session
server/server.mjs     static file server + WebSocket relay (render.yaml, Dockerfile to host it)
tools/                headless checks (see below)
vendor/three/         Three.js r187 (MIT) + bloom post-processing addons
```

### Design notes

- **Arcade flight model.** The cursor commands pitch and yaw rates, and roll is manual. "Flight assist" swings the velocity vector onto the nose at a rate set by the craft's grip, and turns most sideways speed back into forward speed (never more than you had), so light craft carve and heavy ones slide. Throttle sets a target speed. Physics run at a fixed 120 Hz.
- **The wormhole** is a tube round the course spline whose radius varies along the lap (pinches narrow it through stations and tight bends). Each physics step finds the ship's place on the line by hill-climbing from the last one, capped at how far the ship could have flown, pushes it back inside the wall, and counts progress as distance along the line, so laps, positions and gates need no checkpoints. The cap is what lets Helix Braid pass within metres of itself: courses declare their intentional close passes (`crossings`) and split channels (`splits`), and the course check still fails accidental ones.
- **The daily run** is generated from the date with a seeded RNG (no `Math.sin`, so every browser gets identical control points), checked with the same rules as the built-in courses, and re-seeded until it passes.
- **Music.** By default the menus and races play two recorded tracks (`assets/music/`, made with ElevenLabs). Each loops with an equal-power crossfade from a point the game finds itself (past the silent lead-in, before the fade-out, on a whole bar for the race track), the race track is muffled under the countdown and opens on Go, and big explosions dip the music a little. Loading never touches a frame: the menu theme decodes when the audio unlocks, the race track right after, and a race start waits for it with the shader warm-up. Settings > Sound > Music style (or `?music=synth`) switches to the adaptive synthesized music, which also plays when a file is missing.
- **Adaptive music.** The synthesized race track is a step sequencer of nine layers on their own gains. Intensity (speed, boost, supersonic, rival gap) fades layers and opens a filter; last lap, leading and finish change the arrangement on bar lines, supersonic on beats.
- **Set-pieces** are cosmetic and local too: each client times its own off the ship it is watching (js/flight/setpieces.js for the timing, js/space/setpieceView.js for the look), and they only play with props outside the tube wall, so physics and multiplayer never see them.
- **Ghosts and replays** are cosmetic and local: ghosts are stored compactly (about 12 KB per minute, 320 KB budget), and replays read a 7-second rolling buffer of every ship, so the shared simulation is never paused or slowed in multiplayer.
- **Medal times** come from the course itself (length, obstacle density and bend load), calibrated against AI runs, so they work for generated courses too.
- **One seeded world.** Every rock, pod and mine is placed from the course or arena id with a seeded RNG and indexed in a spatial grid used for collisions, laser raycasts and AI look-ahead.
- **Race AI** flies with the same inputs a player has: it pursues a drifting lane down the tunnel, lines up for boost gates, plans speed from the curvature ahead, steers its velocity rather than its nose, dodges or shoots obstacles, and fights rivals in front of it. **Battle AI** picks and sticks to targets, chases for a firing solution, jinks away from incoming missiles, grabs pickups when hurt or out of missiles, and stays inside the arena.
- **Hazards** are deterministic where they can be: plasmoids follow seeded paths, so every client draws the same ones without sync. Vesk drones are simulated by one client (solo, or the multiplayer host) and sent to the others 10 times a second.
- **Demolitions are decided by the victim's game**, like laser hits: the rammer must be supersonic, closing fast and heading into the victim.
- **Destruction**: wrecked ships and broken rocks split into real tumbling chunks of their own mesh, which bounce off the tunnel wall and fade.
- **Everything is generated in code**: sky, planets, asteroids, props and craft. The game ships no textures or models. The only files it loads are the recorded effects and music in `assets/`, and each has a synthesized fallback.

## Checks and debugging

```bash
npm run check                        # wormhole geometry on every course + today's daily and 60 sample dates
node tools/check-courses.mjs 200     #   … or more daily dates
node tools/flight-sim.mjs normal 2   # headless race with weapons: every preset, every course, AI must finish
node tools/flight-sim.mjs normal 1 daily   # just today's daily run
node tools/replay-sim.mjs            # ghost record/pack/delta, replay buffer and highlight bounds
node tools/setpiece-sim.mjs          # set-pieces: course data, final-lap timing, AI runs on each course that has one
node tools/wreck-sim.mjs [seeds] [laps] [hazards]   # wrecks per lap by cause, player vs field (--check: budget)
node tools/career-sim.mjs            # medal targets on every course incl. generated ones, XP, unlocks, saves
node tools/assist-sim.mjs            # hands-off, flailing and backwards pilots must still finish a lap
node tools/battle-sim.mjs normal 180 # headless battle: bots in every arena, kills/deaths/crash stats
node tools/player-sim.mjs            # rough-human pilots with and without assists: hit rate, kills, finishes
node tools/hazard-sim.mjs            # hazards: drones fight, plasmoids are identical on every client
node tools/test-net.mjs              # multiplayer: both transports, relay server, error paths
node tools/bench-sim.mjs             # benchmark stats, dynamic resolution controller, GPU timer
node tools/music-sim.mjs             # recorded music: loop points, crossfades, countdown filter, fallbacks
node tools/ghost-link-sim.mjs        # best-lap ghosts on a real race, ghost links round trip and refuse bad links
npm test                             # all of the above together
```

### Playtest in a real browser

The sims above test the game's logic without drawing anything. The playtest runs the actual game in Chromium, lets the autopilot fly, and takes screenshots:

```bash
npm install && npx playwright install chromium   # once per machine
npm run playtest                     # title + race:corona + battle:driftyard
npm run playtest -- --all            # every course and arena
npm run playtest -- race:veil --laps=2 --headed   # one course, watch it fly
```

It checks that the game boots, the version label matches `package.json`, the race starts and finishes, the ship never gets stuck, the results card fits the screen, and the browser logs no errors. The report and screenshots go to `playtest-report/` (`report.md`, `report.json`, PNGs); it exits non-zero on any failure. Without a GPU (CI, sandboxes) add `--quality=low --timescale=8`; frame rates there are not meaningful.

For the visual side (is the ship easy to see, is the HUD clean, does it feel fast), the Claude Code skill in `.claude/skills/playtest-review` has an agent run the playtest, look at every screenshot against Starwake's design goals and write a verdict.

Visual galleries open in the browser while the game is served: `tools/craft-gallery.html`, `tunnel-gallery.html`, `hazard-gallery.html` and `fx-gallery.html`.

URL parameters for testing:

- `?quick=race&track=shatter` skips the menus and starts a solo race (`corona`, `shatter`, `veil`, `forks`, `braid`, `daily` or `daily-YYYY-MM-DD`).
- `?join=ABCD` joins a multiplayer room (this is what invite links use); `?relay=wss://…` picks the relay.
- `?quick=battle&arena=glacier` starts a solo battle (`driftyard`, `glacier`).
- `?autopilot=1` hands your craft to an AI pilot.
- `?timescale=4` fast-forwards the simulation.
- `?bench=1` runs the benchmark straight away.

### Benchmark and dynamic resolution

Settings → **Run benchmark** (or `?bench=1`) flies a 40-second autopiloted race on Shatterfield with a fixed field of seven AI, at your quality preset and full resolution, timed from the start lights. The report gives average and 1% low frame rate, the 99th percentile and worst frame, hitches, CPU time (update and render) and GPU time per frame, draw calls and triangles. **Copy results** puts it on the clipboard, and it's printed to the console too. Frame rate can't go above the screen's refresh rate, so GPU time is the measure of headroom: under 16.7 ms holds 60 fps. GPU time comes from `EXT_disjoint_timer_query_webgl2`, which some browsers (Firefox by default) don't offer.

While a course loads, the game warms everything up so nothing stalls mid-race: it compiles every shader in the scene (effect pools that start hidden included) for the post-processing buffer it will really draw into, draws the whole scene once with culling off so every mesh and texture is already on the GPU, and runs the post passes once with the speed effect on so the first boost doesn't compile it. The console logs `Prewarm: N shaders in M ms`. The benchmark report then lists anything still compiled or uploaded mid-run, and every hitch with what was new on the GPU that frame and the race events just before it (for example `Hitch at 12.3 s: 84 ms · 2 new shaders · after explosion, debris`), so a remaining stall points to its cause.

Settings → **Dynamic resolution** (on by default) trims the render resolution in 10% steps, down to 65% of the preset, when the frame rate sits under about 50 fps, and brings it back in 5% steps when there's room. With a GPU timer it steps up only when the GPU is under 60% of the 60 fps budget; without one it probes a step up and backs off for longer each time a probe fails.

Settings → **Quality** → **Ultra** is for fast graphics cards. It builds the High scene with a little more in it (more sparks, debris and space dust), draws it at 1.5× the resolution each way and lets the browser scale it down (supersampling), and smooths edges with SMAA in place of FXAA, so thin lines, gate numbers and distant ships stay crisp. The supersampled image is capped at about 10.5 million pixels, so a 4K screen gets less than 1.5×. Dynamic resolution still trims it in heavy moments. Run the benchmark after switching: GPU time under about 12 ms leaves room.

Motion stays even on any refresh rate. The race simulates at a fixed 120 steps a second, which divides 60 Hz evenly but not 75, 90, 144, 165 or 240 Hz, where some frames would get one step and some none and ships would move in uneven jumps. Each frame draws every ship carried forward by the part of a step left over since its last one, then puts the simulation's own pose back, so physics and multiplayer see exactly what they did before. `tools/smooth-sim.mjs` measures it: at 144 Hz the frame-to-frame movement went from 45% uneven to under 0.01%, and at 60 Hz nothing changes.

Settings → **Show frame rate** displays the frame rate, frame time, CPU and GPU time, draw calls and, when it's trimmed, the render resolution. If a machine struggles, set **Quality** to Low (it turns off bloom, lowers resolution and reduces particles). **Speed effects** (Full, Reduced, Off) turns down speed streaks, radial blur, camera shake and FOV kick; Reduce motion caps it at Reduced. **Controller rumble** turns gamepad vibration on or off.

## Versions

The running version shows on the loading screen, the title screen (bottom right) and the bottom of Settings, and is logged to the console. To release, bump `version` in `package.json` (major.minor.patch) and run `npm run stamp`, which writes it and today's date to `js/version.js`. `npm test` fails if the two disagree.

## Credits

Three.js © three.js authors, MIT licence (`vendor/three/LICENSE`). Fonts: Unbounded and Saira via Google Fonts. If those can't load, the game falls back to system fonts.
