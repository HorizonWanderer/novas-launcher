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

The Chat page (under Server) talks to the server through a small server-side mod in [`server-mod/`](server-mod/).
It shares the Minecraft port, so there is nothing extra to open on the host, and players don't
need it. People sign in with their Minecraft account, and the server's bans and whitelist apply.

1. Build it: `node server-mod/build.mjs` (needs a Java 21 compiler, see the top of that file).
2. Put `server-mod/build/novachat-1.5.0.jar` in the NeoForge 1.21.1 server's `mods` folder
   (delete any older `novachat` jar there).
3. Restart the server.

The same mod adds a shutdown warning for the server console (or a full operator):

- `closing 5`: warns everyone now, then at 3 minutes, 1 minute, 30 seconds and the last 10.
- `closing 5 stop`: the same, and stops the server at the end.
- `closing cancel`: calls it off.

## Bounty board

Also part of the server mod. Post one in the launcher (Server, Bounties, "Post a bounty") while you're in
the game: the reward comes out of your inventory. Or in game, hold the reward in your hand and type:

- `/bounty kill Nova`: kill someone. Add a number to put up only that much of what you're holding.
- `/bounty fetch emerald 5`: bring you five emeralds, from anywhere.
- `/bounty loot Nova elytra`: bring you an elytra that came off Nova's body.
- `/bounty task Burn down Nova's house`: anything else. You decide whether it was done.
- `/bounty anonymous kill Nova`: any of the above, but nobody is told who posted it or who earned it.

The server holds the reward until the job is done. The board is also in the launcher, under Server.

- `/bounty`: shows what's open and who earned what lately.
- `/bounty claim 3`: hands over the items for bounty 3, or tells its poster that the task is done.
- `/bounty approve 3` and `/bounty deny 3`: your answer to that (add a name if several people say so).
- `/bounty cancel 3`: takes bounty 3 down and returns the reward. Not while somebody is waiting for
  your answer.

Click a bounty in the launcher for its payment and its proof:

- **Payment:** the server takes the reward when the bounty goes up and hands it over itself, so the
  poster can't refuse to pay for a kill or for items. The receipt says when it was taken and when it arrived.
- **Proof:** the server writes down how it saw a kill, some loot or a delivery. For a `task` it can't
  see, the hunter sends a note and a screenshot, and the poster presses "Pay them" or "Not done".
  Proof that was turned down stays up for everyone to judge, and an operator can still approve it.

Operators can approve, deny and cancel any bounty.

An anonymous bounty is on the board like any other, but without names, also for operators, the
server console, and the poster and hunter about each other. While one is up for killing or looting
someone, their death message and tombstone say "was killed by somebody" instead of naming the
killer. Whoever says they've done an anonymous task is just a number to its poster:
`/bounty approve 3 4821`. Their proof is only shown to the poster, though a picture can of course give
them away. The names are in the world's save file (`data/novachat_bounties.dat`), so
that the right people get paid.

- One kill collects every kill bounty on that player, except ones the killer posted.
- Loot only counts if the server saw that person take it out of the target's corpse (or pick it up
  where they died). Enchanted, named and worn items have to be in your hand when you hand them over.
- Targets must have played on the server, and each person can have 5 bounties up at once.
- Knocking someone off a cliff counts. Deaths with no player to credit (lava on their own, some
  traps and contraptions) and kills by machines such as Create deployers claim nothing.

## Graveyard

Also part of the server mod, and shown on the launcher's Graves page (under Server). Every death gets a tombstone
that everyone can see: who, how, when, roughly where ("somewhere in a Dark Forest"), roughly how much
was lost, and an epitaph to vote on and comment under. The dead player can rewrite their epitaph,
which clears its votes. People can delete their own comments, and operators can delete any. The
server keeps the last 30 tombstones.

Only the player who died also sees their corpse run: the exact coordinates, a map with a pin, and
the time left. The server sends that to nobody else.

- It follows the pack's Corpse mod, or loose items on a server without it. Other grave mods aren't
  followed.
- The countdown uses the server's real timers, which only run while somebody is nearby. The Corpse
  mod's default is no timer at all (`force_time = -1` under `[corpse.despawn]` in
  `corpse-server.toml`); 20 is one second.
- The stamp is RECOVERED once the owner has at least half of it back (counted in stacks), and LOST
  TO THE VOID if it despawns, burns, or somebody else takes it.

