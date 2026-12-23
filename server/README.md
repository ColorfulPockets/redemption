## Live session server
This is the home of the NodeJS live session backend.
It allows a Keeper and their player to communicate through
a Websocket interface with each other.

The isolated [M0 mediasoup authorization proof](./media-prototype/README.md)
tests the planned spatial audio architecture with synthetic audio. It has its
own dependencies and is not connected to this relay or the production website.

In order to run it, you need Node.js 22.12 or newer and a set
of SSL Certificate and Key files in order to run the socket through
a secured connection.

### Local setup

To run the backend locally, use the following commands from the project root:

```shell
npm ci
cd server/
NODE_ENV=development node index.js
```

This will open the backend server on port `8001`. The frontend connects to
port `8001` on its current host automatically, so serve it from `localhost` or
`127.0.0.1` while using the local backend.

### Live setup

Generate a `cert.pem` and `key.pem` file for the domain that your
live session backend will be available under, for example with [Let's Encrypt](https://letsencrypt.org/).
Copy or symlink these 2 files into your `server/` folder and then run
the following commands from the project root:

```shell
npm install
cd server/
node index.js
```

This will make the backend server available at your domain on port 8001.
If you want to have it automatically recover on crash or server restart,
you could use [pm2](https://pm2.keymetrics.io/) with the provided `ecosystem.config.js`

### Spatial preview

Enable `SPATIAL_ENABLED=1` only with a frontend built/served using
`VUE_APP_SPATIAL_ENABLED=true`. Both default to disabled. `PORT` optionally
overrides the relay's default 8001 for isolated tests; the normal frontend still
connects to 8001.

When enabled, the first Keeper must supply a random 32-byte hex credential.
Its hash pins ownership of that ephemeral room; later Keeper connections must
prove the same credential. The frontend saves it per room in local storage.
There is no account/billing authorization, credential recovery, or persistence
across server restarts. Rooms expire after one hour with no open connections.
Keep WSS/certificate configuration and secrets protected in production.

Players use the existing secret-derived IDs. The authenticated Keeper supplies
the public eligible roster (up to 20); only those identities plus the Keeper may
enter/move. Unseated clients receive public snapshots but cannot move. Duplicate
connections for an identity are rejected. Seat claims cannot impersonate another
identity. Spatial commands cannot be relayed or sent through direct messages
as forged server snapshots.

Movement has independent token buckets rather than the legacy game-message
budget: normally 12.5 client updates/sec and at most 15 server snapshots/sec,
with bounded bursts. The 1000x700 world enforces finite coordinates, bounds,
160 units/sec movement with at most 250 ms of accumulated credit, increasing
sequence numbers, and a phase epoch. Night stops movement. Membership and
positions are separate from Logbook seats; disconnected positions remain for
reconnect, but removing a player from the eligible roster removes their position.
Errors are explicitly returned and logged. No media service is started.

See [the website README](../README.md#spatial-room-preview-m1-no-audio) for
controls and the real 21-client and production-browser validation commands.

### Allowing access from different domains

Currently the backend server only accepts connections coming from
pages hosted on github.io or localhost. If you want to use your own
domain for the page, make sure to adjust the domain whitelist pattern
around line 15 in the `index.js`:

```ecmascript 6
  verifyClient: info =>
    !!info.origin.match(
      /^https?:\/\/([^.]+\.github\.io|localhost|live\.clocktower\.online|eddbra1nprivatetownsquare\.xyz)/i
    )
```
