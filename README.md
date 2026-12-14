# Nova's Launcher

A forest-themed Minecraft launcher for one modpack: **Cheese Man One Year**.
The modpack lives in [`pack/`](pack/) in this repo and updates itself on every friend's
client. There is no import step.

- Run in dev: `npm install` then `npm start`
- Build installers: `npm run dist` (outputs to `dist/`)
- Publish a pack update: replace the file in `pack/` and push.

## Publishing a launcher update

Installed (Setup) copies check this repo's GitHub Releases, download a newer version
and install it on restart. The portable `.exe` doesn't update itself.

1. Raise `version` in `package.json` (for example `1.1.0` to `1.1.1`) and commit.
2. Run `npm install`, then `npm run dist`.
3. On GitHub, create a release tagged `v` + that version (for example `v1.1.1`).
4. Attach these files from `dist/`: `NovasLauncher-Setup.exe`,
   `NovasLauncher-Setup.exe.blockmap`, `latest.yml` and `NovasLauncher-Portable.exe`.
5. Publish it (not as a draft or pre-release).
