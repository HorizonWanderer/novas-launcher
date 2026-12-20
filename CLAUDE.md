# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Nova's Launcher: a Windows Electron Minecraft launcher built around one modpack ("Cheese Man One Year"), plus user-managed client-side mods, resource packs and shaders. Plain JS (CommonJS), no bundler, no framework, no TypeScript. Runtime deps are `msmc` (Microsoft auth), `adm-zip`, `electron-updater` and `three` (loaded in the renderer straight from `node_modules/three/build/three.module.js`; `package.json` keeps the rest of the package out of the build).

## Commands

- `npm start`: run the app in dev (`electron .`).
- `npm run dist`: build `dist/NovasLauncher-Portable.exe` and `dist/NovasLauncher-Setup.exe` (electron-builder, portable + NSIS).
- `npm run bake`: redo the 3D campsite's baked light (`src/renderer/camp/baked.mjs`) after changing `camp/world.mjs`.
- `npm run icon`: regenerate `build/icon.png` from the pixel art in `build/make-icon.js`.
- `node --check <file>`: the only "lint". There is no test suite.

npm 11 blocks install scripts, so after a fresh `npm install` the Electron binary may be missing. Fetch it with `node node_modules/electron/install.js`.

### Dev-only env hooks (in `src/main.js`)

- `NOVA_PACK_REPO=<owner/repo>`: point at a different pack repo.
- `NOVA_ROOT=<dir>`: use a different data root instead of `%APPDATA%\.novas-launcher`. Always set this when testing so the real install isn't touched.
- `NOVA_SHOT=<file.png>`: capture the window about 3 s after load, then quit. Optional extras:
  - `NOVA_VIEW=mods|settings|shots|console`: switch to that view first.
  - `NOVA_JS=<js>`: run this script in the page after switching.

  Use these to visually check UI changes.

The core modules (everything except `auth.js`) run under plain Node. To test the engine headlessly, write a script that calls `paths.init(testDir)` and then uses `minecraft` / `modpack` / `mods` directly.

## Architecture

**Process split.** All filesystem, network and process work happens in the main process (`src/main.js` + `src/core/*`). The renderer (`src/renderer/`) is sandboxed (`contextIsolation: true`, strict CSP) and reaches main only through `window.nova` from `src/preload.js`:

- `nova.call(channel, ...args)`: every main-side handler is registered with `handle()`, which wraps results as `{ok, data | error}`. The preload unwraps these and throws on error.
- `nova.on`: push events. Only the channels listed in `preload.js` (such as `progress`, `log`, `game:state`, `chat`) are allowed.

To add a feature, register a new `handle('x:y', ...)` in main.js and call it from `app.js`. Long operations go through `guarded()`, which serializes them using a single `busy` flag.

**Data root layout** (from `core/paths.js`):

- `shared/`: a vanilla-launcher-style `versions/`, `libraries/` and `assets/` tree. The Forge/NeoForge installers write into it too.
- `runtime/java-N/`: Temurin JREs downloaded on demand. `core/java.js` picks the version from the vanilla JSON's `javaVersion.majorVersion`.
- `instance/`: the game directory (`--gameDir`).
- `client-mods/`: the user's own jars, plus `client-mods.json` (enabled flag and Modrinth metadata).
- `pack/`:
  - `state.json`: installed pack metadata plus the list of every file the pack installed.
  - `current.mrpack|zip`: a copy of the pack, used by Repair.
  - `client-synced.json`
- `config.json`, `account.dat`: the refresh token, encrypted with `safeStorage`.

**Custom install/launch engine (`core/minecraft.js`).** This replaces `@xmcl/*`, whose npm releases were broken when this was written. Don't reintroduce it without checking that it installs.

- Version JSONs are merged along the `inheritsFrom` chain. Libraries are deduped by `group:artifact:classifier`, and the child version wins.
- Fabric and Quilt get their profile JSON from the meta APIs.
- Forge and NeoForge (1.13+ only) run the official installer headless (`--installClient <shared>`, falling back to `--install-client`) with `java.exe`, after the vanilla jar is prepared. The resulting version id is read from `version.json` inside the installer jar.
- The vanilla jar is copied to `versions/<launchId>/<launchId>.jar`, because Forge's `ignoreList` matches `${version_name}.jar`.
- Natives (DLLs) are extracted from both legacy classifier natives and modern `:natives-windows` artifacts.
- The game's stdout is log4j XML (from the vanilla logging config). `log4jParser` converts it back to readable lines for the Console tab.

Fabric 1.20.1 and Forge 1.20.1-47.3.0 have been verified to boot. NeoForge and Quilt are implemented but not yet verified.

**Modpack vs client mods. Keep these separate.**

- There is exactly one modpack, linked to GitHub. `core/source.js` holds `PACK_REPO` (`owner/repo`) and `PACK_DIR` (`pack`). There is no import UI and no user-set pack link; do not add one.
- `modpack.sync()` lists `pack/` via the GitHub contents API, picks the newest `.mrpack` (else `.zip`), and compares the git blob `sha` with `state.sourceRef`. It downloads and installs only if that differs. The renderer calls `pack:sync` on boot (full-screen overlay on first run, silent afterwards) and `game:play` calls it again, failing soft when offline.
- `core/modpack.js` installs Modrinth `.mrpack` files (skipping `env.client: unsupported`, extracting `overrides/` and `client-overrides/`) and CurseForge zips:
  - With a CurseForge API key, it uses the official files API.
  - Without one, it uses the public `curseforge.com/api/v1/mods/{p}/files/{f}/download` redirect, which is unverified.
- On a pack update, files from the old pack that the new one dropped are deleted, but only under `mods/`, `resourcepacks/` and `shaderpacks/`. `options.txt` and `servers.dat` are never overwritten.
- Client mods live in `client-mods/`. Right before launch, `mods.sync()` does two things:
  1. Deletes the jars it copied into `instance/mods` last time (tracked in `client-synced.json`).
  2. Copies in the enabled ones, skipping any filename that the pack already ships.

  Never write user mods straight into `instance/mods`.
- Resource packs and shaders are installed directly into the instance folders, with metadata in `.novas-meta.json`.
- `mods.packProjects()` hashes the pack's jars and asks Modrinth's `version_files` endpoint which projects they are, then caches the result in `state.projectInfo`. This powers the "In pack" badges and makes dependency installs skip mods the pack already provides.

**Play pipeline** (`game:play` in main.js), in order:

1. `modpack.sync()` (check GitHub for a pack update).
2. `auth.launchToken()` (msmc refresh).
3. `ensureVanillaJson`.
4. `ensureJava`.
5. `installLoader`.
6. `prepareVersion` (downloads jar, libraries, assets, log config and natives, with progress events).
7. `mods.sync()`.
8. `launch()`.

The game is spawned detached with stdout/stderr going to `game-out.log` / `game-err.log` (never pipes), so closing the launcher leaves Minecraft running. `core/session.js` tails those files and `config.session` lets a reopened launcher pick the game back up; `pack:sync` does nothing while it runs.

When the game exits, main updates `config.stats` (playtime, sessions, `firstPlayed` for the "Day X of 365" ring) and reports any crash report newer than the launch.

**Campfire lobby.** `core/lobby.js` pings the first server in `instance/servers.dat` (status request only). "Online" means on that server; there is no presence backend. Everyone the server's player sample has named is kept in `roster.json` with their skin as a data URL (the CSP blocks renderer fetches), and at most 12 get a seat. `renderer/lobby.js` polls it, draws the name tags and passes the people to the 3D scene.

**Server chat.** `server-mod/` is a server-only NeoForge 1.21.1 mod (built by `node server-mod/build.mjs` against the launcher's installed libraries; Java isn't part of the npm build). It takes over connections on the Minecraft port that start with `NOVACHAT1`, so hosts need no extra port. `core/chat.js` is the launcher end; it and `ChatSession.java` share one wire format, so change them together. Sign-in is Mojang's join / hasJoined proof with a `nova-chat` prefixed hash, then AES-GCM frames; the access token only ever goes to Mojang. Server text is untrusted: `renderer/chat.js` only sets it with `textContent`.

**Bounty board.** Also in `server-mod/`: `BountyLedger` (the rules, plain Java; jobs are KILL, FETCH, LOOT or TASK), `BountyData` (saved in the world as `data/novachat_bounties.dat`) and `BountyBoard` (the `/bounty` command, kills, payouts). Rewards are escrowed items, and every one leaves through `ledger.owed`, delivered only to an online, living player. `Looting` watches open corpses for LOOT jobs. Nobody may learn who posted or earned an `anonymous` bounty, operators, the console and the two people themselves included: never put `poster()`, `claimer()` or a hunter's name from one into a message, the log or `snapshot()` (which only says `mine`/`won` to that person). `huntedInSecret()` also takes the killer's name out of the death message and tombstone, through an extra entry in the victim's combat tracker. The launcher gets the board over the chat connection (`welcome.bounties`, then `bounties` messages) and `renderer/bounties.js` shows it, with a panel per bounty for its receipt (`paid`, `paidAt`, `seen`) and proof. `renderer/postbounty.js` is the posting form. What launchers ask (`bountyForm`, `bountyItems`, `bountyPost`, `bountyClaim`, `bountyJudge`, `bountyPicture`) goes through `chat.bounty()` with a request number to `BountyDesk`, which always answers. Proof pictures are screenshots re-saved as small JPEGs by `bounty:proof` in main.js, kept by `BountyPictures` in the world's `data/novachat_proof/` while the bounty is on the board; for an anonymous bounty only the poster and that hunter may fetch them, and only the winner is told when it was paid. Reward pictures come from the installed vanilla jar (`core/icons.js`).

**Graveyard.** Also in `server-mod/`: `Tombstone` and `Run` (the rules, plain Java), `GraveData` (saved as `data/novachat_graves.dat`) and `Graveyard` (deaths, following corpses and items, messages). `Graveyard.stone()` is public and `Graveyard.run()` is private to the dead player, sent only through `gateway.only()`: never put anything from `Run` (coordinates, map, timer) into a stone. `Corpses` reads the Corpse mod by reflection. A death is buried at the end of its tick, because the Corpse mod handles drops at the same priority we do. Launchers send `vote`, `comment`, `uncomment` and `epitaph`; `renderer/graves.js` draws it all with `textContent`. The headstones are painted at run time by `src/renderer/stones.js` (a few variants, picked by tombstone id); a stone shows only name, date, epitaph and stamp, and the side panel has the rest.

**Skins.** `core/skins.js` changes the skin through Mojang's profile API (using `auth.token()`, a cached token) and first saves the current one to `skins/` in the data root, so nothing is lost. Mojang's texture links are `http://`, and the renderer's CSP can't load them, so skins travel to the renderer as data URLs. The Skin page's 3D figure is `camp/skinview.mjs`.

**3D campsite (`renderer/camp/`, ES modules, three.js r187 without a bundler).** One full-window WebGL scene behind the whole UI; the campers stand in it.

- `world.mjs`: the world as plain arrays. It must stay deterministic and free of DOM and three.js, because `build/bake-camp.mjs` ray traces light for exactly the same vertices into `baked.mjs`. After changing it, run `npm run bake` (about 40 s; `RAYS=64` for a quick draft), or the scene refuses to start.
- `camp.mjs`: the engine (materials, lights, seating, camera framing, lake reflection, quality levels). It places the fire in the middle of `#lobby`, whatever the window size.
- `people.mjs` (jointed skins), `textures.mjs` (all painted in code; don't add Mojang's), `scenes.mjs` (colours and light per look), `effects.mjs` (sky, water, fire, weather), `lens.mjs` (light shafts, depth of field, bloom, tone mapping).
- `forest.js` still paints the flat forest. It shows while 3D loads and whenever 3D is off: `graphics: 'flat'`, no graphics card, a lost context, or `auto` finding even the lightest level too slow. `forestFx` holds the wanted state and fires `forest:change`; `camp.mjs` follows it and fires `camp:on` / `camp:off`.
- It draws 60 fps on Home, 30 fps on other pages or unfocused, and nothing while hidden or while the game runs.

**Renderer.** The sidebar has five buttons; Server, You and Settings each hold a group of pages, whose tabs are one `.seg.group` in index.html that `show()` moves into the open page's `.view-head`. Put a new page in a group rather than adding a sidebar button, and show a dot with `badge()`. `index.html` plus one `app.js` (views toggled by `.view.active`), `forest.js` (the flat painted background, and `window.forestFx`, which app.js uses to control both backgrounds) and `styles.css`.

- Theme colours are CSS variables. Accent presets are `body[data-accent=...]` overriding `--accent`, `--accent2` and `--accent3`. The palette is forest green with multicolour accents (lime, gold/"cheese", berry, sky, violet, mint, amber); keep new UI consistent with it.
- A scene is an entry in `SCENES` in both forest.js and camp/scenes.mjs, a `body[data-scene=...]` panel tint and a preview tile in Settings.
- Background music is `renderer/music/*.mp3` (listed in `TRACKS` in app.js, unpacked from the asar). It stays quiet while the game runs.
- Anything that comes from the Modrinth API or from filenames must go through `esc()`, and image URLs through `safeUrl()`, before reaching `innerHTML`.
