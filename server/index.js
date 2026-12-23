const crypto = require("crypto");
const fs = require("fs");
const https = require("https");
const { URL } = require("url");
const WebSocket = require("ws");
const client = require("prom-client");
const { SpatialRoom, COMMANDS: spatialCommands } = require("./spatial.cjs");
const spatialEnabled = process.env.SPATIAL_ENABLED === "1";
const audioEnabled = process.env.AUDIO_ENABLED === "1";
if (audioEnabled && !spatialEnabled)
  throw new Error("AUDIO_ENABLED requires SPATIAL_ENABLED=1");
const iceServers = audioEnabled
  ? JSON.parse(process.env.MEDIA_ICE_SERVERS || "[]")
  : [];
if (
  audioEnabled &&
  (!Array.isArray(iceServers) ||
    iceServers.some(
      (entry) =>
        !entry ||
        typeof entry !== "object" ||
        !(
          typeof entry.urls === "string" ||
          (Array.isArray(entry.urls) &&
            entry.urls.length &&
            entry.urls.every((url) => typeof url === "string"))
        ),
    ))
)
  throw new Error("MEDIA_ICE_SERVERS must be a JSON array of ICE servers");
const audioModule = audioEnabled ? require("./audio.cjs") : null;
const audio = audioEnabled
  ? audioModule.createAudioService({
      listenIp: process.env.MEDIA_LISTEN_IP,
      announcedAddress: process.env.MEDIA_ANNOUNCED_ADDRESS,
      iceServers,
    })
  : null;
const spatialRooms = new Map();
const port = Number(process.env.PORT || 8001);

// Create a Registry which registers the metrics
const register = new client.Registry();
// Add a default label which is added to all metrics
register.setDefaultLabels({
  app: "clocktower-online",
});

const PING_INTERVAL = 30000; // 30 seconds

const options = {};

if (process.env.NODE_ENV !== "development") {
  options.cert = fs.readFileSync(
    "/etc/letsencrypt/live/clocktower.live/fullchain.pem",
  );
  options.key = fs.readFileSync(
    "/etc/letsencrypt/live/clocktower.live/privkey.pem",
  );
}

const server = https.createServer(options);
const wss = new WebSocket.Server({
  ...(process.env.NODE_ENV === "development" ? { port } : { server }),
  verifyClient: (info) =>
    info.origin &&
    !!info.origin.match(
      /^https?:\/\/([^.]+\.github\.io|localhost|127\.0\.0\.1)/i,
    ),
});

function noop() {}

// calculate latency on heartbeat
function heartbeat() {
  this.latency = Math.round((new Date().getTime() - this.pingStart) / 2);
  this.counter = 0;
  this.isAlive = true;
}

// map of channels currently in use
const channels = {};

// metrics
const metrics = {
  players_concurrent: new client.Gauge({
    name: "players_concurrent",
    help: "Concurrent Players",
    collect() {
      this.set(wss.clients.size);
    },
  }),
  channels_concurrent: new client.Gauge({
    name: "channels_concurrent",
    help: "Concurrent Channels",
    collect() {
      this.set(Object.keys(channels).length);
    },
  }),
  channels_list: new client.Gauge({
    name: "channel_players",
    help: "Players in each channel",
    labelNames: ["name"],
    collect() {
      for (let channel in channels) {
        this.set(
          { name: channel },
          channels[channel].filter(
            (ws) =>
              ws &&
              (ws.readyState === WebSocket.OPEN ||
                ws.readyState === WebSocket.CONNECTING),
          ).length,
        );
      }
    },
  }),
  messages_incoming: new client.Counter({
    name: "messages_incoming",
    help: "Incoming messages",
  }),
  messages_outgoing: new client.Counter({
    name: "messages_outgoing",
    help: "Outgoing messages",
  }),
  connection_terminated_host: new client.Counter({
    name: "connection_terminated_host",
    help: "Terminated connection due to host already present",
  }),
  connection_terminated_spam: new client.Counter({
    name: "connection_terminated_spam",
    help: "Terminated connection due to message spam",
  }),
  connection_terminated_timeout: new client.Counter({
    name: "connection_terminated_timeout",
    help: "Terminated connection due to timeout",
  }),
  connection_terminated_player_validate: new client.Counter({
    name: "connection_terminated_player_validate",
    help: "Terminated connection due to player validation failure",
  }),
};

// register metrics
for (let metric in metrics) {
  register.registerMetric(metrics[metric]);
}

// a new client connects
wss.on("connection", function connection(ws, req) {
  // url pattern: clocktower.live/<channel>/<playerId|host>
  const url = new URL(req.url, "wss://clocktower.live/");
  [ws.channel, ws.playerId] = url.pathname
    .replace(/^\//, "")
    .split("/")
    .map((c) => decodeURIComponent(c));
  ws.channel = ws.channel.toLowerCase();
  if (spatialEnabled) {
    const secret = url.searchParams.get("keeperSecret");
    let room = spatialRooms.get(ws.channel);
    if (ws.playerId === "host") {
      if (
        !secret ||
        !/^[a-f0-9]{64}$/.test(secret) ||
        (room && !room.authenticateKeeper(secret))
      ) {
        console.warn("Rejected spatial Keeper admission", ws.channel);
        ws.close(
          1000,
          "The spatial server requires this room's Keeper credential.",
        );
        return;
      }
      if (!room) {
        room = new SpatialRoom(secret);
        spatialRooms.set(ws.channel, room);
      }
    }
    if (
      channels[ws.channel]?.some(
        (peer) =>
          peer.playerId === ws.playerId && peer.readyState === WebSocket.OPEN,
      )
    ) {
      console.warn("Rejected duplicate spatial identity", ws.channel);
      ws.close(1000, "This identity already has a connection to the room.");
      return;
    }
  }
  // check for another host on this channel
  if (
    ws.playerId === "host" &&
    channels[ws.channel] &&
    channels[ws.channel].some(
      (client) =>
        client !== ws &&
        client.readyState === WebSocket.OPEN &&
        client.playerId === "host",
    )
  ) {
    console.log(ws.channel, "duplicate host");
    ws.close(1000, `The channel "${ws.channel}" already has a host`);
    metrics.connection_terminated_host.inc();
    return;
  }
  // Validate the player ID to confirm it's not an impersonation.
  if (ws.playerId && ws.playerId.indexOf("__s_") === 0) {
    let correctPlayerId;
    let rawSecret = url.searchParams.get("secret");
    if (rawSecret) {
      let playerSecret = new Uint8Array(Buffer.from(rawSecret, "base64url"));
      const digestInput = new Uint8Array([
        155,
        113,
        7,
        193,
        229,
        225,
        124,
        147,
        153,
        27,
        254,
        60,
        164,
        234,
        108,
        10,
        ...playerSecret,
      ]);
      correctPlayerId =
        "__s_" +
        crypto.createHash("sha256").update(digestInput).digest("base64url");
    }
    if (ws.playerId !== correctPlayerId) {
      console.log(
        ws.channel,
        ws.playerId,
        ws._socket.remoteAddress,
        "possible player impersonation rejected",
      );
      ws.close(1000, "Player secret failed to validate.");
      metrics.connection_terminated_player_validate.inc();
      return;
    }
  }
  ws.isAlive = true;
  ws.pingStart = new Date().getTime();
  ws.counter = 0;
  ws.spatialBudget = 40;
  ws.spatialRateTime = Date.now();
  ws.audioBudget = 40;
  ws.audioRateTime = Date.now();
  ws.audioPending = 0;
  // add channel to list
  if (!channels[ws.channel]) {
    channels[ws.channel] = [];
  }
  channels[ws.channel].push(ws);
  // start ping pong
  ws.ping(noop);
  ws.on("pong", heartbeat);
  if (spatialEnabled) {
    const room = spatialRooms.get(ws.channel);
    if (room)
      ws.send(JSON.stringify(["spatialState", room.snapshot(ws.playerId)]));
    ws.on("close", () => {
      const current = spatialRooms.get(ws.channel);
      if (!current) return;
      if (audio) {
        audio
          .room(ws.channel, current)
          .change(() => current.leave(ws.playerId, ws))
          .catch((error) =>
            console.error("Audio disconnect cleanup failed", error),
          );
      } else current.leave(ws.playerId, ws);
    });
  }
  // handle message
  ws.on("message", function incoming(data) {
    data = data.toString();
    metrics.messages_incoming.inc();
    let parsed;
    try {
      parsed = JSON.parse(data);
      if (!Array.isArray(parsed) || typeof parsed[0] !== "string") {
        throw new Error("Messages must be command arrays.");
      }
    } catch (error) {
      console.warn("Rejected malformed relay message", error.message);
      return;
    }
    const messageType = JSON.stringify(parsed[0].toLowerCase());
    const spatialType = [...spatialCommands].find(
      (command) => JSON.stringify(command.toLowerCase()) === messageType,
    );
    if (parsed[0].toLowerCase().startsWith("audio")) {
      const request = parsed[1];
      const requestId = request?.requestId;
      const respond = (payload) => {
        if (ws.readyState === WebSocket.OPEN)
          ws.send(JSON.stringify(["audioResponse", { requestId, ...payload }]));
      };
      if (
        parsed[0] !== "audioRequest" ||
        !request ||
        typeof requestId !== "string" ||
        requestId.length < 1 ||
        requestId.length > 128 ||
        typeof request.method !== "string" ||
        request.method.length > 64 ||
        data.length > 32768
      ) {
        respond({
          error: { code: "INVALID_REQUEST", message: "Invalid audio request." },
        });
        return;
      }
      const now = Date.now();
      ws.audioBudget = Math.min(
        40,
        ws.audioBudget + ((now - ws.audioRateTime) * 20) / 1000,
      );
      ws.audioRateTime = now;
      if (ws.audioBudget < 1) {
        respond({
          error: {
            code: "RATE_LIMIT",
            message: "Audio request rate exceeded.",
          },
        });
        return;
      }
      if (ws.audioPending >= 16) {
        respond({
          error: {
            code: "RATE_LIMIT",
            message: "Too many audio requests are pending.",
          },
        });
        return;
      }
      ws.audioBudget--;
      const room = spatialRooms.get(ws.channel);
      if (!audio || !room) {
        respond({
          error: {
            code: "MEDIA_UNAVAILABLE",
            message: "Audio is unavailable.",
          },
        });
        return;
      }
      ws.audioPending++;
      audio
        .room(ws.channel, room)
        .request(ws.playerId, ws, request.method, request.params)
        .then((result) => respond({ result }))
        .catch((error) => {
          const classified = error instanceof audioModule.AudioError;
          if (!classified)
            console.error("Audio RPC failed (internal media error).");
          respond({
            error: {
              code: classified ? error.code : "MEDIA_ERROR",
              message: classified ? error.code : "Media request failed.",
            },
          });
        })
        .finally(() => {
          ws.audioPending--;
        });
      return;
    }
    if (spatialType) {
      try {
        if (!spatialEnabled)
          throw new Error("Spatial preview is disabled on this server.");
        const now = Date.now();
        ws.spatialBudget = Math.min(
          40,
          ws.spatialBudget + ((now - ws.spatialRateTime) * 30) / 1000,
        );
        ws.spatialRateTime = now;
        if (ws.spatialBudget < 1) {
          console.warn(
            "Disconnected spatial request flood",
            ws.channel,
            ws.playerId,
          );
          ws.close(1000, "Spatial request rate exceeded.");
          return;
        }
        ws.spatialBudget--;
        if (data.length > 8192)
          throw new Error("Spatial message is too large.");
        const [command, params] = parsed;
        if (command !== spatialType)
          throw new Error("Invalid spatial command.");
        const room = spatialRooms.get(ws.channel);
        if (!room)
          throw new Error("Wait for the Keeper to open the spatial room.");
        const change = () => {
          switch (command) {
            case "spatialConfigure":
              room.configure(ws.playerId, params);
              break;
            case "spatialJoin":
              room.join(ws.playerId, ws);
              break;
            case "spatialLeave":
              room.leave(ws.playerId, ws);
              break;
            case "spatialMove":
              room.move(ws.playerId, ws, params);
              break;
            case "spatialWake":
              room.wake(ws.playerId, ws, params);
              break;
            case "spatialNomination":
              room.nomination(ws.playerId, ws, params);
              break;
            case "spatialChatCall":
              room.chatCall(ws.playerId, ws, params);
              break;
            case "spatialRecall":
              room.callBack(ws.playerId, ws, params);
              break;
            default:
              throw new Error("Clients cannot publish spatial snapshots.");
          }
        };
        if (audio) {
          const mediaRoom = audio.room(ws.channel, room);
          const invalidate =
            [
              "spatialConfigure",
              "spatialJoin",
              "spatialLeave",
              "spatialWake",
              "spatialNomination",
            ].includes(command) ||
            (command === "spatialMove" &&
              mediaRoom.moveChangesAudio(ws.playerId, params));
          mediaRoom.change(change, invalidate).catch((error) => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify(["spatialError", error.message]));
              ws.send(
                JSON.stringify(["spatialState", room.snapshot(ws.playerId)]),
              );
            }
          });
        } else change();
      } catch (error) {
        console.warn(
          "Rejected spatial request",
          ws.channel,
          ws.playerId,
          error.message,
        );
        ws.send(JSON.stringify(["spatialError", error.message]));
        const room = spatialRooms.get(ws.channel);
        if (room)
          ws.send(JSON.stringify(["spatialState", room.snapshot(ws.playerId)]));
      }
      return;
    }
    // check rate limit (max 5msg/second)
    ws.counter++;
    if (ws.counter > (5 * PING_INTERVAL) / 1000) {
      console.log(ws.channel, "disconnecting user due to spam");
      ws.close(
        1000,
        "Your app seems to be malfunctioning, please clear your browser cache.",
      );
      metrics.connection_terminated_spam.inc();
      return;
    }
    const keeperCommands = new Set([
      '"fates"',
      '"gs"',
      '"town"',
      '"player"',
      '"isnight"',
    ]);
    if (
      spatialEnabled &&
      parsed[0] === "claim" &&
      (ws.playerId === "host" ||
        !Array.isArray(parsed[1]) ||
        parsed[1][1] !== ws.playerId ||
        !ws.playerId?.startsWith("__s_"))
    ) {
      console.warn("Rejected impersonated spatial seat claim", ws.channel);
      ws.send(
        JSON.stringify([
          "spatialError",
          "Seat claims must use your authenticated identity.",
        ]),
      );
      return;
    }
    if (ws.playerId !== "host" && keeperCommands.has(messageType)) {
      console.warn("Rejected non-Keeper game state update", messageType);
      return;
    }
    switch (messageType) {
      case '"fates"':
        if (ws.playerId !== "host") {
          console.warn("Rejected non-Keeper Fate state update");
          break;
        }
        channels[ws.channel].forEach((client) => {
          if (client !== ws && client.readyState === WebSocket.OPEN) {
            client.send(data);
            metrics.messages_outgoing.inc();
          }
        });
        break;
      case '"ping"':
        // ping messages will only be sent host -> all or all -> host
        channels[ws.channel].forEach(function each(client) {
          if (
            client !== ws &&
            client.readyState === WebSocket.OPEN &&
            (ws.playerId === "host" || client.playerId === "host")
          ) {
            client.send(
              data.replace(
                /latency/,
                (client.latency || 0) + (ws.latency || 0),
              ),
            );
            metrics.messages_outgoing.inc();
          }
        });
        break;
      case '"direct"':
        // handle "direct" messages differently
        console.log(
          new Date(),
          wss.clients.size,
          ws.channel,
          ws.playerId,
          ws._socket.remoteAddress,
          data,
        );
        try {
          const dataToPlayer = JSON.parse(data)[1];
          if (
            Object.values(dataToPlayer).some(
              (message) =>
                typeof message?.[0] === "string" &&
                (spatialCommands.has(message[0]) ||
                  message[0].toLowerCase().startsWith("audio")),
            )
          ) {
            console.warn("Rejected direct spatial command");
            break;
          }
          if (
            ws.playerId !== "host" &&
            Object.values(dataToPlayer).some((message) =>
              keeperCommands.has(JSON.stringify(message[0])),
            )
          ) {
            console.warn("Rejected non-Keeper direct game state update");
            break;
          }
          channels[ws.channel].forEach(function each(client) {
            if (
              client !== ws &&
              client.readyState === WebSocket.OPEN &&
              dataToPlayer[client.playerId]
            ) {
              client.send(JSON.stringify(dataToPlayer[client.playerId]));
              metrics.messages_outgoing.inc();
            }
          });
        } catch (e) {
          console.log("error parsing direct message JSON", e);
        }
        break;
      default:
        // all other messages
        console.log(
          new Date(),
          wss.clients.size,
          ws.channel,
          ws.playerId,
          data,
        );
        channels[ws.channel].forEach(function each(client) {
          if (client !== ws && client.readyState === WebSocket.OPEN) {
            client.send(data);
            metrics.messages_outgoing.inc();
          }
        });
        break;
    }
  });
});

// start ping interval timer
const interval = setInterval(function ping() {
  // ping each client
  wss.clients.forEach(function each(ws) {
    if (ws.isAlive === false) {
      metrics.connection_terminated_timeout.inc();
      return ws.terminate();
    }
    ws.isAlive = false;
    ws.pingStart = new Date().getTime();
    ws.ping(noop);
  });
  // clean up empty channels
  for (let channel in channels) {
    if (
      !channels[channel].length ||
      !channels[channel].some(
        (ws) =>
          ws &&
          (ws.readyState === WebSocket.OPEN ||
            ws.readyState === WebSocket.CONNECTING),
      )
    ) {
      metrics.channels_list.remove({ name: channel });
      delete channels[channel];
    }
  }
}, PING_INTERVAL);

const spatialInterval = spatialEnabled
  ? setInterval(() => {
      for (const [channel, room] of spatialRooms) {
        const peers = (channels[channel] || []).filter(
          (peer) => peer.readyState === WebSocket.OPEN,
        );
        if (peers.length) room.lastActive = Date.now();
        if (!peers.length && Date.now() - room.lastActive > 60 * 60 * 1000) {
          spatialRooms.delete(channel);
          audio?.delete(channel);
          continue;
        }
        room.clearChatCalls();
        if (!room.dirty) continue;
        room.dirty = false;
        for (const peer of peers)
          peer.send(
            JSON.stringify(["spatialState", room.snapshot(peer.playerId)]),
          );
      }
    }, 1000 / 15)
  : null;

// handle server shutdown
wss.on("close", function close() {
  clearInterval(interval);
  clearInterval(spatialInterval);
  audio?.close();
});

if (audioEnabled && typeof process.once === "function") {
  const shutdown = () => {
    clearInterval(interval);
    clearInterval(spatialInterval);
    audio.close();
    for (const socket of wss.clients) socket.terminate();
    wss.close();
    if (server.listening) server.close();
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

// prod mode with stats API
if (process.env.NODE_ENV !== "development") {
  console.log("server starting");
  server.listen(port);
  server.on("request", (req, res) => {
    res.setHeader("Content-Type", register.contentType);
    register.metrics().then((out) => res.end(out));
  });
}
