# M0: mediasoup authorization proof

This is an isolated local feasibility test, **not a production media service**.
It does not alter the game's UI, relay, or production dependency manifest.
The approved rules and milestone tracking live in the private utilities repo's
`design_docs/llm/SPATIAL_VIDEO_CHAT_PLAN.md`.

## Run

Requires Node >=22.12 and Chromium. From this directory:

```sh
npm ci
npx playwright install chromium
npm test
```

If Chrome is already installed, skip the Chromium download and use:

```sh
CHROME_EXECUTABLE="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" npm test
```

The worker installer uses the architecture of Node. On Apple Silicon with an
Intel/Rosetta Node, version 3.34.1 has no Darwin x64 prebuilt worker; a local
mixed-architecture build can fail. Use the official native worker explicitly:

```sh
mkdir -p tmp
curl -fL https://github.com/versatica/mediasoup/releases/download/3.34.1/mediasoup-worker-3.34.1-darwin-arm64.tgz -o tmp/worker.tgz
tar -xzf tmp/worker.tgz -C tmp
MEDIASOUP_WORKER_BIN="$PWD/tmp/mediasoup-worker" npm ci
rm tmp/worker.tgz
MEDIASOUP_WORKER_BIN="$PWD/tmp/mediasoup-worker" \
CHROME_EXECUTABLE="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
npm test
```

The retained native worker is an ignored local dependency cache. If building a
worker instead, mediasoup requires Python >=3.10 and a compatible C++ toolchain;
select a supported Python using `PYTHON`. No global package changes are required.

`npm run test:policy` runs only deterministic policy/control tests.
`npm run test:media` runs only the real browser/SFU proof.

## What it proves

The runner starts one real mediasoup worker/router, a loopback-only HTTP
signaling endpoint on an automatically chosen port, and three independent
headless browser contexts: two players and a Keeper. Each publishes an
oscillator-generated Opus microphone-shaped track. It never requests access to
a real microphone or camera. Browser output is muted.

- Allowed listeners receive both inbound RTP and a decoded non-silent waveform.
- Moving outside proximity revokes delivery; re-entry grants fresh delivery.
- A hostile listener keeps its old receiver open and repeatedly asks for denied
  subscriptions, including forged identity/Keeper fields.
- Whisper partners retain private audio; the outsider loses both outgoing
  whisper tracks, while its own audio reaches a whisper member at -18 dB.
- Night closes daytime audio; private and multi-player wake groups work despite
  distance. Sleeping players cannot subscribe or send into the wake group.
- Wake membership changes and daytime restoration revoke/regrant correctly.
- Consumers start paused. Old-epoch consume/resume requests cannot restore
  access after a phase change, even with a new-epoch retry.
- Forged/expired credentials, foreign transport/consumer ownership, video
  publication, and client attempts to change policy are rejected.
- Membership revocation invalidates admission and closes media; fresh admission
  reconnects the same stable identity with a new producer.

The script prints JSON measurements and a final `PASS` record, or exits nonzero.
Positive controls require >=10 received packets, positive bytes, and decoded
RMS >0.005 in each one-second measurement. Revoked controls allow a 750 ms
in-flight/buffer grace, then require exactly zero new received packets/bytes
and RMS <0.0001. This is not a measured worst-case revocation-latency guarantee.

A silent HTML audio element activates Chromium's remote decoder; the single
non-silent measurement path uses Web Audio. Its stream is never recorded.
The runner closes browsers, HTTP connections, transports, and worker on exit.

## Authorization boundary

`controller.cjs` owns admission, transports, producers, consumers, and policy.
Clients can request delivery but cannot create a working server consumer
without authorization. Every request is bound to its bearer credential, not
client-supplied identity, role, source position, or seat index.

The trusted harness issues random, short-lived, room-scoped opaque credentials
only for its registered audio-eligible members. There is no public credential
issuer or policy-change endpoint. The controller serializes asynchronous media
operations and trusted policy changes, checks access epochs on consume/resume,
and closes unauthorized server consumers before a transition returns.
Whisper attenuation is presentation, not the privacy boundary.

## Not yet implemented or qualified

- Real game admission, Keeper authentication, invite links, reconnect/session
  leases, credential delivery, room lifecycle, and disconnect detection.
  The harness explicitly invokes membership revocation; production must wire
  that to authoritative membership and transport lifecycle.
- Server-validated player movement, boundary hysteresis, whisper consent/expiry,
  UI notifications, night staging, and Logbook overlay.
- Production HTTPS/WSS, public ICE addresses, TCP/TURN fallback, abuse limits,
  multi-room isolation tests, and deployment supervision.
- 21-person capacity, concurrent-room costs, packet-loss/mobile testing,
  minimum revocation latency, and optional video.
- Two simultaneous whisper pairs are covered by policy tests, not by this
  three-browser media test.

Credential expiry here limits admission requests; it is not an automatic
active-session timeout. Production needs explicit session lease/revocation rules.
Do not expose this harness or reuse the existing relay's `host` URL as media
authentication. The chosen architecture is self-hosted mediasoup with trusted
server-created, directed consumers and no required audio transcoding.
