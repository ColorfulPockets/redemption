# Redemption of Fell Harbor

A virtual town square and logbook for Redemption of Fell Harbor (ROFH).

## Local Development

Use Node.js 22.12 or newer (Node 24 is used in CI). The website now uses Vite
and Vue 3's official compatibility build, retaining the existing Vue 2-style
components and UI while removing the unsupported Vue CLI/Vue 2 dependency
chain. Vuex 4 and the Vue 3 Font Awesome component are used; the icon component
runs in Vue 3 mode so its click handlers retain their intended behavior.
The spatial feature flag and local URLs are unchanged.

Licensed Redemption artwork is not included in this repository. Generated
icon SVGs and parchment under `src/assets/generated-redemption/` are ignored
by Git; supply appropriately licensed assets separately. The JSON files there
contain configuration rather than artwork and remain available to the build.
Generic placeholders and sound effects are included.

```sh
npm ci
npm run serve -- --host localhost --port 8090
```

The development server refuses to silently switch ports if 8090 is occupied.
Stop the old server before restarting after dependency updates. Vite serves the
root `index.html`; unchanged static assets remain in `public/`.

Validation:

```sh
npm test
npm run lint-ci
npm run build
npm audit
```

Do not use `npm audit fix --force` to resolve an incompatible dependency chain.

Open <http://localhost:8090/>. The optional live-session backend runs separately on port 8001:

```sh
cd server
NODE_ENV=development node index.js
```

## Logbook and Fates

Hosting attempts to copy the Player Link automatically. If the browser blocks
clipboard access (for example, after the session-name prompt in Firefox), a
prompt displays the link for manual copying. You can retry with **Copy Player
Link** in the session menu; hosting does not depend on clipboard permission.

The Keeper's token-circle view is called the Logbook. Existing saved view
preferences are migrated automatically.

Choose three available Fates (or all of them if a town has fewer than three)
through **Choose Fates**, either manually or with **Choose randomly**. Game
creation and role assignment provide access to this selection.
Available Fate icons appear below player counts. Click any Fate to open a
readable, dynamically styled version of its printed tarot card, or use **Show All**
to view all chosen available Fates together, including those already assigned.
The Keeper can
assign it to a player from that card, or return an assigned Fate to the pool.
Players can hold multiple Fates, and assignments are visible to everyone.

The `fatesUsed` value in `src/counts.json` limits total assignments, not Fates
per player. It defaults to three when missing. Once the limit is reached, remaining available Fates
show **Locked**. The rest of the town's Fates appear in **Fate Deck**, collapsed
by default; they can be inspected but not assigned. Choosing another town
clears availability and assignments. Fate state is saved locally, included in
game-state export/import, and synchronized to players joining a live session.

## Spatial room (M4, opt-in)

The spatial room is opt-in and disabled by default. Run both ends with their
flags enabled, in separate terminals from the repository root:

```sh
NODE_ENV=development SPATIAL_ENABLED=1 node server/index.js
VUE_APP_SPATIAL_ENABLED=true npm run serve -- --host localhost --port 8090
```

With the spatial flag enabled, the room is the main view, not a modal. Host or
join normally; admitted players automatically enter after claiming a seat.
Enable **Logbook editing** at the top to interact with the existing token
circle inside the central circle, including seat claims, roles and reminders.
Disable editing to click avatars instead. Editing does not leave the room or
disconnect audio. The Keeper has a separate avatar at the circle center.
Use WASD/arrows or the on-screen movement buttons. The camera follows your
avatar, including at world edges; the world is larger than the viewport.
Assets remain clearly marked placeholders. Without audio flags, no microphone
or camera is requested.

Movement pauses for covering dialogs, text entry, lost focus, votes, disconnects,
night and the nomination phase, but not small top-right menus. Audio continues
while editing/opening dialogs. In the Keeper's **Logbook** menu, **Start
Nomination phase** teleports everyone to their seat-associated circle positions,
centers the camera on the Keeper and locks movement. **End Nomination phase**
resumes free movement. Individual nominations/votes keep their existing controls.

The personal-radius diameter is one third of the central circle (radius 60
versus 180 world units; proximity entry threshold 50). Click a distant avatar,
or use **Find someone to chat**, to display a speech bubble above yourself
containing `!` and their name. It expires after 15 seconds, can be cleared or
replaced, and grants no audio access. Departure and phase changes clear it.
The Keeper's **Call everyone back** is a separate notification visible through
dialogs and during night, not a teleport or an audio grant; it persists until
**Clear circle call**, and reconnecting players receive the active call.

The server validates roster membership, connection identity, sequence/phase,
map bounds, speed, and a separate movement rate budget. It publishes snapshots
up to 15 times/second; clients interpolate remote motion. Keeper credentials
are random and saved locally per room, never included in player links.
Use the same browser/profile to reconnect as Keeper. Room ownership is pinned
in server memory until an hour without connected clients; restarting the server
loses rooms and credentials. This is ephemeral room creation, not an account or
paid-host authorization system. Use WSS and protect credentials for production;
do not enable the server flag without deploying the matching frontend.

Tests:

```sh
node tests/spatial.test.js
node tests/spatial-relay.test.js
VUE_APP_SPATIAL_ENABLED=true npm run build
# Uses the existing isolated M0 package's Playwright dependency:
npm ci --prefix server/media-prototype
CHROME_EXECUTABLE="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
node tests/spatial-ui.cjs
# Exercise development compilation too (does not use dist):
TEST_VITE_DEV=1 VUE_APP_SPATIAL_ENABLED=true \
CHROME_EXECUTABLE="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
node tests/spatial-ui.cjs
# Verify the default-disabled classic view with its own relay:
npm run build
TEST_CLASSIC_ONLY=1 \
CHROME_EXECUTABLE="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
node tests/spatial-ui.cjs
```

See [the M0 prototype setup](server/media-prototype/README.md) for the native
worker installation workaround on Intel/Rosetta Node running on Apple Silicon,
or use its installed Playwright Chromium without `CHROME_EXECUTABLE`.
The UI test creates its own local relay/preview, redirects only the relay socket
endpoint to its isolated port, and blocks external analytics/network requests.
It also tests hosting with denied clipboard access, Fate selection/cards, and
bundled artwork. Both spatial and classic production modes are covered;
`TEST_VITE_DEV=1` runs the same spatial flow through Vite's development compiler.

## Spatial audio (M2/M3, opt-in)

Audio runs inside the persistent M4 room. Both spatial flags and both audio
flags are required:

```sh
NODE_ENV=development SPATIAL_ENABLED=1 AUDIO_ENABLED=1 node server/index.js
VUE_APP_SPATIAL_ENABLED=true VUE_APP_AUDIO_ENABLED=true \
npm run serve -- --host localhost --port 8090
```

Audio uses mediasoup and Opus, never video or recording. Join explicitly in the
spatial room, choose a microphone or listen-only mode, and unmute intentionally.
Outside the central circle, nearby participants hear distance-attenuated audio.
Non-whispering participants inside the circle hear one another at normal gain.
Inviting a nearby participant inside the circle to whisper requires acceptance;
both avatars visibly indicate the whisper. Each whisper's outgoing audio reaches
only its partner; both partners hear non-whispering central-circle audio at
-18 dB. On returning to public mode, microphones are muted until explicitly
unmuted. Invitations and accepted whispers each expire after 30 seconds.
Night disables ordinary audio and movement. The Keeper can select connected
players in the room's **Night wake group** controls, then **Wake selected
players**. Only that group and the connected Keeper can hear one another,
regardless of daytime positions. Selected players see the spatial view and
explicitly join/unmute audio; everyone else sees a sleeping screen.
**Return group to sleep** ends the group. Replacing a group or returning to day
mutes microphones before any newly authorized speech; unmute intentionally.
Player disconnects revoke their wake access. Keeper disconnects put the whole
group to sleep; reconnect never restores a wake grant.
Wake-group state is transient, and sleepers do not receive its participant list.

The trusted relay binds media requests to authenticated spatial membership.
Client-supplied identities, position claims, producer IDs or subscription
requests do not grant access. Consumers are closed when authorization changes.
The media session is transient and not saved in game-state exports.
On a brief socket reconnect, an already joined participant may rejoin
listen-only; microphone publication never resumes automatically. To use the
microphone again, leave audio, choose the microphone mode and rejoin/unmute.

The native mediasoup worker must match the installed version and host
architecture. Normal installation uses mediasoup's native install step; on an
Apple Silicon machine running Intel/Rosetta Node, use a matching installed
ARM64 worker:

```sh
npm ci --ignore-scripts
MEDIASOUP_WORKER_BIN="/absolute/path/to/mediasoup-worker" \
NODE_ENV=development SPATIAL_ENABLED=1 AUDIO_ENABLED=1 node server/index.js
```

The server package is an optional dependency so a failed native installation
does not break M1-only use. Enabling audio still requires its JavaScript package
and a working native worker; missing either produces an explicit media error.

Local microphone access requires `localhost` or a secure origin. Deployment
requires HTTPS/WSS, reachable media addresses/UDP ports, and tested TURN fallback.
The relay defaults to loopback media addresses. Set `MEDIA_LISTEN_IP` to the
server's bind address and `MEDIA_ANNOUNCED_ADDRESS` to its reachable advertised
address when testing from another device. `MEDIA_ICE_SERVERS` accepts a JSON
array of standard ICE-server objects (`urls`, optional `username` and
`credential`) for STUN/TURN; supply deployment secrets through the environment,
not source files. ICE configuration is delivered only to admitted audio clients.
Do not expose the development server as a production host. Permission denial,
autoplay blocking and transport failures must be shown to users; use a headset
and separate devices for meaningful manual echo/quality tests, rather than
multiple live microphones on the same computer.

For automatic verification, browser tests substitute synthetic audio, without
requesting the operator's microphone or camera. Human headset/laptop-speaker,
Firefox, remote-network and TURN quality checks remain deployment gates.

```sh
VUE_APP_SPATIAL_ENABLED=true VUE_APP_AUDIO_ENABLED=true npm run build
MEDIASOUP_WORKER_BIN="/absolute/path/to/mediasoup-worker" \
TEST_AUDIO=1 \
CHROME_EXECUTABLE="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
node tests/spatial-ui.cjs
```

Omit `MEDIASOUP_WORKER_BIN` when the package-installed native worker is usable.
The test starts and stops its own relay and serves the built site on isolated
ports; it does not replace a running development server.

## Town and Role Data

`src/towns.json` contains one entry per town. The Google Sheets utility generates each town from a worksheet, using the worksheet title as its name. Town IDs use the title's initials for multiword names (`Fell Harbor` becomes `fh`) and its normalized name for a single word (`WIP` becomes `wip`). Town records contain `id`, `name`, `author`, `description`, and `roles`. The generated `src/night_order_reference.json` contains the grouped printed night order and Fates; `src/night_order_markers.json` supplies token markers. Tabs without named roles still produce towns, while rows missing required role data are skipped.

`src/roles.json` contains role records with a normalized `id` from each role name and `name`, `town`, `type`, `ability`, `timing`, `reminders`, `firstNightInstructions`, `otherNightInstructions`, and an empty `flavor` string. `timing` and `reminders` are arrays. The `Setup` timing marks roles that affect setup.

Spreadsheet role types map to the app's existing categories as follows:

| Spreadsheet type | JSON `type` |
| --- | --- |
| Townsfolk | `townsfolk` |
| Stranger | `strangers` |
| Corrupted | `corrupted` |
| Beast | `beasts` |
| Visitor | `traveller` |
| Modifier | `modifier` |
| Legacy | `legacy` |
| Haunt | `haunt` |

`Legacy` and `Haunt` are included in generated JSON but are not currently loaded into the playable role pool. Generated town records do not include `isOfficial`, `level`, `firstNight`, or `otherNight`.

`src/counts.json` contains player-count composition rows using `townsfolk`, `drunks`, `strangers`, `corrupted`, and `beasts`. A Drunk may be a Townsfolk or Stranger. The randomizer assigns a Drunk slot to a Stranger with a 25% chance when available; the Keeper can adjust the selection and mark the player with a Drunk reminder. Paired `0 or 1` spreadsheet counts become one Drunk and zero Strangers by default.

## Role `special` Metadata

Generated roles do not include a `special` property. The previous role catalog used `special` as an array of descriptors with `type`, `name`, and optional fields such as `time`, `value`, or `global`.

The site currently interprets only `{"type":"selection","name":"bag-disabled"}`. It marks that role as unavailable for assignment/distribution and shows it as a selection warning. The site does not implement any other `special` descriptors listed below; they are legacy metadata, not active ROFH behavior.

| Descriptor | Extra fields seen | Current site behavior |
| --- | --- | --- |
| `selection / bag-disabled` | none | Prevents assigning/distributing the role. |
| `selection / bag-duplicate` | none | No behavior. |
| `selection / good-duplicate` | none | No behavior. |
| `selection / evil-duplicate` | none | No behavior. |
| `reveal / replace-character` | none | No behavior. |
| `signal / logbook` | `time: night` | No behavior. |
| `player / open-eyes` | `time: night` | No behavior. |
| `ability / pointing` | `time`, sometimes `global: corrupted` | No behavior. |
| `ability / ghost-votes` | `time: day` | No behavior. |
| `ability / distribute-roles` | `time: pregame` | No behavior. |
| `vote / hidden` | none | No behavior. |
| `vote / multiplier` | `value` | No behavior. |
| `reminder / public` | none | No behavior. |

`README_old.md` preserves the previous repository README.
