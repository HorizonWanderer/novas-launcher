# Nova's Launcher

A forest-themed Minecraft launcher for one modpack: **Cheese Man One Year**.
The modpack is attached to this repo's `modpack` release (or lives in [`pack/`](pack/))
and updates itself on every friend's client. There is no import step.

- Run in dev: `npm install` then `npm start`
- Build installers: `npm run dist` (outputs to `dist/`)
- Publish a pack update: see below.

## Publishing a modpack

The pack can be a Modrinth `.mrpack`, a CurseForge `.zip`, or a plain `.zip` of a game
folder (`mods`, `config`, and optionally `defaultconfigs`, `kubejs`, `resourcepacks`,
`shaderpacks`).

1. On GitHub, create a release tagged `modpack` and tick **Set as a pre-release**. Without
   that tick it hides the launcher's own updates.
2. Attach the pack file, up to 2 GB.
3. For an update, attach a file with a higher version in its name and delete the old one.

A plain zip is assumed to be Minecraft 1.21.1 with NeoForge 21.1.268. To change that,
put a `nova-pack.json` beside `mods`:
`{ "version": "1.1.0", "minecraft": "1.21.1", "loader": "neoforge", "loaderVersion": "21.1.268" }`

## Publishing a launcher update

Installed (Setup) copies check this repo's GitHub Releases, download a newer version
and install it on restart. The portable `.exe` doesn't update itself.

1. Raise `version` in `package.json` (for example `1.1.0` to `1.1.1`) and commit.
2. Run `npm install`, then `npm run dist`.
3. On GitHub, create a release tagged `v` + that version (for example `v1.1.1`).
4. Attach these files from `dist/`: `NovasLauncher-Setup.exe`,
   `NovasLauncher-Setup.exe.blockmap`, `latest.yml` and `NovasLauncher-Portable.exe`.
5. Publish it (not as a draft or pre-release).

## Chat from the launcher

The Chat page talks to the server through a small server-side mod in [`server-mod/`](server-mod/).
It shares the Minecraft port, so there is nothing extra to open on the host, and players don't
need it. People sign in with their Minecraft account, and the server's bans and whitelist apply.

1. Build it: `node server-mod/build.mjs` (needs a Java 21 compiler, see the top of that file).
2. Put `server-mod/build/novachat-1.1.1.jar` in the NeoForge 1.21.1 server's `mods` folder.
3. Restart the server.

The same mod adds a shutdown warning for the server console (or a full operator):

- `closing 5`: warns everyone now, then at 3 minutes, 1 minute, 30 seconds and the last 10.
- `closing 5 stop`: the same, and stops the server at the end.
- `closing cancel`: calls it off.

