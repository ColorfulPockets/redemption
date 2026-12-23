const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const {
  chromium,
} = require("../server/media-prototype/node_modules/playwright");

async function freePort() {
  const socket = net.createServer();
  await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  return port;
}

async function main() {
  const port = await freePort();
  const relay = spawn(process.execPath, ["server/index.js"], {
    env: {
      ...process.env,
      NODE_ENV: "development",
      SPATIAL_ENABLED: process.env.TEST_CLASSIC_ONLY === "1" ? "0" : "1",
      AUDIO_ENABLED: process.env.TEST_AUDIO === "1" ? "1" : "0",
      PORT: String(port),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const unexpected = [];
  const errors = [];
  const root = path.resolve("dist");
  let vite;
  const preview = http.createServer((req, res) => {
    if (vite) return vite.middlewares(req, res);
    const filename = path.resolve(
      root,
      "." + new URL(req.url, "http://localhost").pathname,
    );
    const actual = filename === root ? path.join(root, "index.html") : filename;
    if (!actual.startsWith(root + path.sep) || !fs.existsSync(actual)) {
      res.statusCode = 404;
      res.end();
      return;
    }
    res.setHeader(
      "Content-Type",
      actual.endsWith(".js")
        ? "text/javascript"
        : actual.endsWith(".css")
          ? "text/css"
          : actual.endsWith(".html")
            ? "text/html"
            : "application/octet-stream",
    );
    fs.createReadStream(actual).pipe(res);
  });
  let browser;
  let logs = "";
  relay.stdout.on("data", (data) => {
    logs = (logs + data).slice(-12000);
  });
  relay.stderr.on("data", (data) => {
    logs = (logs + data).slice(-12000);
  });
  try {
    if (process.env.TEST_VITE_DEV === "1") {
      const { createServer } = await import("vite");
      vite = await createServer({
        server: { middlewareMode: true, hmr: false },
      });
    }
    await new Promise((resolve) => preview.listen(0, "127.0.0.1", resolve));
    let ready = false;
    for (let attempt = 0; attempt < 100 && !ready; attempt++) {
      const socket = net.connect(port, "127.0.0.1");
      ready = await new Promise((resolve) => {
        socket.once("connect", () => {
          socket.destroy();
          resolve(true);
        });
        socket.once("error", () => resolve(false));
      });
      if (!ready) await delay(20);
    }
    assert.ok(ready, logs);
    browser = await chromium.launch({
      headless: true,
      ...(process.env.TEST_AUDIO === "1" ? { args: ["--mute-audio"] } : {}),
      ...(process.env.CHROME_EXECUTABLE
        ? { executablePath: process.env.CHROME_EXECUTABLE }
        : {}),
    });
    const url = `http://127.0.0.1:${preview.address().port}`;
    const createPage = async () => {
      const context = await browser.newContext();
      if (process.env.TEST_AUDIO === "1") {
        await context.addInitScript(() => {
          window.audioTestPeers = [];
          window.audioTestSources = [];
          window.audioTestGains = [];
          window.audioTestContexts = [];
          const Peer = window.RTCPeerConnection;
          window.RTCPeerConnection = class extends Peer {
            constructor(...args) {
              super(...args);
              window.audioTestPeers.push(this);
            }
          };
          const Context = window.AudioContext;
          window.AudioContext = class extends Context {
            constructor(...args) {
              super(...args);
              window.audioTestContexts.push(this);
            }
            createGain() {
              const gain = super.createGain();
              const analyser = this.createAnalyser();
              analyser.fftSize = 2048;
              gain.connect(analyser);
              window.audioTestGains.push({ gain, analyser });
              return gain;
            }
            createMediaStreamSource(stream) {
              const source = super.createMediaStreamSource(stream);
              const analyser = this.createAnalyser();
              analyser.fftSize = 2048;
              source.connect(analyser);
              window.audioTestSources.push({ stream, analyser });
              return source;
            }
          };
          Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
            configurable: true,
            value: async (constraints) => {
              if (constraints.video || !constraints.audio)
                throw new Error("Synthetic test must request audio only.");
              const context = new Context();
              await context.resume();
              const oscillator = context.createOscillator();
              oscillator.frequency.value = 440;
              const destination = context.createMediaStreamDestination();
              oscillator.connect(destination);
              oscillator.start();
              return destination.stream;
            },
          });
        });
      }
      // Only route the production client's socket to this test's isolated relay.
      await context.addInitScript((port) => {
        window.gtag = () => {};
        window.audioTestMessages = [];
        const Base = window.WebSocket;
        window.WebSocket = class extends Base {
          constructor(url, protocols) {
            const target = new URL(url);
            const isRelay = target.port === "8001";
            if (isRelay) target.port = String(port);
            super(target.toString(), protocols);
            this.isAudioTestRelay = isRelay;
            if (isRelay) {
              window.spatialTestSocket = this;
              this.addEventListener("message", (event) => {
                const message = JSON.parse(event.data);
                if (
                  typeof message[0] === "string" &&
                  message[0].startsWith("audio")
                )
                  window.audioTestMessages.push(message);
              });
            }
          }
          send(data) {
            if (this.isAudioTestRelay && typeof data === "string") {
              const message = JSON.parse(data);
              if (
                typeof message[0] === "string" &&
                message[0].startsWith("audio")
              )
                window.audioTestMessages.push(message);
            }
            return super.send(data);
          }
        };
      }, port);
      await context.route("**/*", (route) => {
        if (
          route
            .request()
            .url()
            .startsWith(url + "/")
        )
          return route.continue();
        return route.abort();
      });
      const page = await context.newPage();
      page.on("pageerror", (error) => unexpected.push(error));
      page.on("dialog", async (dialog) => {
        errors.push(dialog.message());
        await dialog.dismiss();
      });
      await page.goto(url);
      return page;
    };
    const host = await createPage();
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 900, height: 1100 },
    ]) {
      await host.setViewportSize(viewport);
      if (process.env.TEST_CLASSIC_ONLY !== "1") {
        await host.waitForFunction(() => {
          const circle = document
            .querySelector(".spatial-circle")
            .getBoundingClientRect();
          return (
            Math.abs(circle.left + circle.width / 2 - innerWidth / 2) < 2 &&
            Math.abs(circle.top + circle.height / 2 - innerHeight / 2) < 2
          );
        });
      }
      const layout = await host.evaluate(() => {
        const rect = (selector) =>
          document.querySelector(selector).getBoundingClientRect().toJSON();
        return {
          root: rect("#app-root"),
          app: rect("#app"),
          intro: rect(".intro"),
        };
      });
      assert.equal(
        layout.root.height,
        viewport.height,
        "Mount wrapper must fill the viewport",
      );
      assert.equal(
        layout.app.height,
        viewport.height,
        "App must fill the viewport before adding players",
      );
      assert.ok(
        layout.intro.top >= 0 && layout.intro.bottom <= viewport.height,
        `Introduction must not be clipped: ${JSON.stringify({ viewport, layout })}`,
      );
    }
    await host.setViewportSize({ width: 1280, height: 720 });
    await host.evaluate(() => {
      const store =
        document.querySelector("#app-root").__vue_app__.config.globalProperties
          .$store;
      for (let index = 0; index < 5; index++)
        store.commit("players/add", `Player ${index + 1}`);
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async () => {
            throw new DOMException(
              "Clipboard write was blocked due to lack of user activation.",
              "NotAllowedError",
            );
          },
        },
      });
    });
    host.removeAllListeners("dialog");
    let manualLink = "";
    host.on("dialog", async (dialog) => {
      if (dialog.message().startsWith("Enter a channel")) {
        await dialog.accept("spatial-ui");
      } else if (
        dialog.message().startsWith("Unable to copy the Player Link")
      ) {
        manualLink = dialog.defaultValue();
        await dialog.dismiss();
      } else {
        errors.push(dialog.message());
        await dialog.dismiss();
      }
    });
    await host.locator("#controls .menu > svg").click();
    await host.locator(".tabs svg[data-icon='broadcast-tower']").click();
    await host.getByText("Host (Keeper)", { exact: false }).click();
    await host.waitForFunction(
      () =>
        document.querySelector("#app-root").__vue_app__.config.globalProperties
          .$store.state.session.sessionId === "spatialui",
    );
    assert.equal(manualLink, url + "/#spatialui");
    await host
      .getByRole("button", { name: "Choose randomly", exact: true })
      .click();
    await host
      .getByRole("button", { name: "Make available", exact: true })
      .click();
    await host.waitForFunction(
      () => !document.querySelector(".fate-selection"),
    );
    await host.locator("#controls .menu > svg").click();
    assert.equal(
      await host.locator(".fate-panel .available button").count(),
      3,
    );
    assert.equal(
      await host.locator(".fate-panel .deck").getAttribute("open"),
      null,
    );
    await host.getByRole("button", { name: "Show All", exact: true }).click();
    await host.waitForSelector(".fate-detail .fate-cards");
    assert.equal(await host.locator(".fate-detail .fate-card").count(), 3);
    await host.keyboard.press("Escape");
    await host.waitForFunction(() => !document.querySelector(".fate-detail"));
    assert.ok(
      await host.evaluate(
        (prefix) => {
          const store =
            document.querySelector("#app-root").__vue_app__.config
              .globalProperties.$store;
          return [...store.state.roles.values()].some((role) =>
            store.getters.getImage(role, 0).startsWith(prefix),
          );
        },
        process.env.TEST_VITE_DEV === "1" ? "/src/assets/" : "/assets/",
      ),
      "Generated role artwork must use bundled Vite asset URLs",
    );
    if (process.env.TEST_CLASSIC_ONLY === "1") {
      assert.equal(
        await host.getByRole("button", { name: /Spatial preview/ }).count(),
        0,
      );
      assert.equal(await host.locator("#townsquare").isVisible(), true);
      assert.equal(unexpected.length, 0, unexpected.map(String).join("\n"));
      assert.equal(errors.length, 0, errors.join("\n"));
      console.log(
        "Classic production UI: hosting, clipboard fallback, Fate selection/cards, bundled artwork and disabled spatial flag passed.",
      );
      return;
    }
    await host.waitForSelector(".spatial-avatar.own");
    const player = await createPage();
    await player.evaluate(() => {
      const store =
        document.querySelector("#app-root").__vue_app__.config.globalProperties
          .$store;
      store.commit("session/setSpectator", true);
      store.commit("session/setSessionId", "spatial-ui");
    });
    await player.waitForFunction(
      () =>
        document.querySelector("#app-root").__vue_app__.config.globalProperties
          .$store.state.players.players.length === 5,
    );
    await player.evaluate(() =>
      document
        .querySelector("#app-root")
        .__vue_app__.config.globalProperties.$store.commit(
          "session/claimSeat",
          0,
        ),
    );
    await player.waitForFunction(() => {
      const store =
        document.querySelector("#app-root").__vue_app__.config.globalProperties
          .$store;
      return store.state.players.players[0].id === store.state.session.playerId;
    });
    await player.waitForSelector(".spatial-avatar.own");
    if (process.env.TEST_AUDIO === "1") {
      const { verifyAudio } = require("./audio-browser.cjs");
      await verifyAudio({ host, player, createPage });
    }
    const snapshot = (page) =>
      page.evaluate(() => {
        const { state } =
          document.querySelector("#app-root").__vue_app__.config
            .globalProperties.$store;
        return {
          own: state.spatial.snapshot?.participants.find(
            (person) =>
              person.id ===
              (state.session.isSpectator ? state.session.playerId : "host"),
          ),
          seats: state.players.players.map((person) => ({
            name: person.name,
            id: person.id,
          })),
          night: state.logbook.isNight,
          error: state.spatial.error,
        };
      });
    const before = await snapshot(player);
    await player.bringToFront();
    await player.locator(".spatial-map").focus();
    await player.keyboard.down("ArrowUp");
    await player.waitForFunction(
      (y) => {
        const store =
          document.querySelector("#app-root").__vue_app__.config
            .globalProperties.$store;
        return (
          store.state.spatial.snapshot.participants.find(
            (person) => person.id === store.state.session.playerId,
          ).y <
          y - 60
        );
      },
      before.own.y,
      { timeout: 4000 },
    );
    await player.keyboard.up("ArrowUp");
    await player.waitForTimeout(150);
    const moved = await snapshot(player);
    assert.ok(
      moved.own.y < before.own.y - 60,
      "Arrow movement must change server position",
    );
    assert.deepEqual(
      moved.seats,
      before.seats,
      "World movement must preserve seat order",
    );
    assert.equal(moved.error, "");
    await player.keyboard.down("s");
    await player.waitForTimeout(400);
    await player.keyboard.up("s");
    assert.equal(
      (await snapshot(player)).night,
      false,
      "S must move, not change phase",
    );
    await host.bringToFront();
    await host.waitForFunction(() =>
      document
        .querySelector("#app-root")
        .__vue_app__.config.globalProperties.$store.state.spatial.snapshot?.participants.some(
          (p) => p.id === "host",
        ),
    );
    const hostBefore = await snapshot(host);
    await host.locator(".spatial-map").click({ position: { x: 10, y: 10 } });
    await host.keyboard.down("a");
    await host.waitForFunction(
      (x) =>
        document
          .querySelector("#app-root")
          .__vue_app__.config.globalProperties.$store.state.spatial.snapshot.participants.find(
            (person) => person.id === "host",
          ).x <
        x - 60,
      hostBefore.own.x,
      { timeout: 4000 },
    );
    await host.keyboard.up("a");
    assert.equal(
      (await snapshot(host)).seats.length,
      5,
      "A must not add a player",
    );
    const hostAfter = await snapshot(host);
    assert.ok(
      hostAfter.own.x < hostBefore.own.x - 40,
      JSON.stringify({ hostBefore, hostAfter }),
    );
    await player.bringToFront();
    await host.waitForTimeout(200);
    await host.waitForFunction(() => {
      const map = document
        .querySelector(".spatial-map")
        .getBoundingClientRect();
      const avatar = document
        .querySelector(".spatial-avatar.own")
        .getBoundingClientRect();
      return (
        Math.abs(avatar.left + avatar.width / 2 - map.left - map.width / 2) <
          2 &&
        Math.abs(avatar.top + avatar.height / 2 - map.top - map.height / 2) < 2
      );
    });
    await host
      .getByRole("checkbox", { name: "Logbook editing", exact: true })
      .check();
    const roleToken = host
      .locator("#townsquare .circle > li")
      .first()
      .locator(".player .token");
    const tokenBox = await roleToken.boundingBox();
    await roleToken.click({
      position: { x: tokenBox.width / 2, y: tokenBox.height * 0.85 },
    });
    await host.waitForSelector(".role .role-groups");
    const modalPosition = await host.locator(".role .modal").boundingBox();
    assert.ok(
      modalPosition.x >= 0 && modalPosition.y >= 0,
      "Embedded Logbook modals remain viewport overlays",
    );
    await host.locator(".role .tokens > li.townsfolk").first().click();
    await host.waitForFunction(() => !document.querySelector(".role"));
    const hostRole = await host.evaluate(
      () =>
        document.querySelector("#app-root").__vue_app__.config.globalProperties
          .$store.state.players.players[0].role.id,
    );
    assert.ok(hostRole, "Keeper can assign roles in the embedded Logbook");
    assert.equal(
      await player.evaluate(
        () =>
          document.querySelector("#app-root").__vue_app__.config
            .globalProperties.$store.state.players.players[0].role.id || "",
      ),
      "",
      "Keeper's secret role is not disclosed by spatial snapshots",
    );
    await host.locator("#townsquare .circle > li").first().hover();
    await host
      .locator("#townsquare .circle > li")
      .first()
      .getByRole("button", { name: "Add reminder", exact: true })
      .click();
    await host.waitForSelector(".generic-reminders");
    await host.locator(".generic-reminders > li").first().click();
    await host.waitForFunction(
      () => !document.querySelector(".reminder-search"),
    );
    assert.equal(
      await host.evaluate(
        () =>
          document.querySelector("#app-root").__vue_app__.config
            .globalProperties.$store.state.players.players[0].reminders.length,
      ),
      1,
    );
    await host
      .getByRole("checkbox", { name: "Logbook editing", exact: true })
      .uncheck();
    if (process.env.TEST_AUDIO === "1") {
      assert.equal(
        await host.evaluate(
          () =>
            document.querySelector("#app-root").__vue_app__.config
              .globalProperties.$store.state.audio.joined,
        ),
        true,
        "Audio membership survives role/reminder editing and dialogs",
      );
    }
    const unfocused = await snapshot(host);
    await host.waitForTimeout(300);
    assert.deepEqual(
      (await snapshot(host)).own,
      unfocused.own,
      "Lost focus must pause movement",
    );
    await host.bringToFront();
    await host.locator(".spatial-map").focus();
    await host.evaluate(() =>
      document
        .querySelector("#app-root")
        .__vue_app__.config.globalProperties.$store.commit(
          "toggleModal",
          "reference",
        ),
    );
    await host.waitForTimeout(150);
    const paused = await snapshot(host);
    await host.keyboard.down("d");
    await host.waitForTimeout(350);
    await host.keyboard.up("d");
    assert.deepEqual(
      (await snapshot(host)).own,
      paused.own,
      "Dialogs must stop movement",
    );
    await host.evaluate(() =>
      document
        .querySelector("#app-root")
        .__vue_app__.config.globalProperties.$store.commit("toggleModal"),
    );
    await verifyMainRoom(host, player);
    await host.evaluate(() =>
      document
        .querySelector("#app-root")
        .__vue_app__.config.globalProperties.$store.commit("toggleNight", true),
    );
    await player.waitForFunction(
      () =>
        document.querySelector("#app-root").__vue_app__.config.globalProperties
          .$store.state.spatial.snapshot.night,
    );
    assert.equal(await player.locator(".spatial-map").count(), 0);
    if (process.env.TEST_AUDIO === "1")
      await require("./audio-browser.cjs").verifyNight(player);
    assert.ok(
      (await player.locator(".spatial-room").innerText()).includes("disabled"),
    );
    const nightPosition = await snapshot(player);
    await host.evaluate(() =>
      document
        .querySelector("#app-root")
        .__vue_app__.config.globalProperties.$store.commit(
          "toggleNight",
          false,
        ),
    );
    await player.waitForSelector(".spatial-map");
    assert.deepEqual(
      (await snapshot(player)).own,
      nightPosition.own,
      "Day must restore positions",
    );
    await player
      .getByRole("checkbox", { name: "Logbook editing", exact: true })
      .check();
    assert.equal(await player.locator(".spatial-room").count(), 1);
    assert.equal(await player.locator("#townsquare").isVisible(), true);
    await player
      .getByRole("checkbox", { name: "Logbook editing", exact: true })
      .uncheck();
    await player.waitForSelector(".spatial-avatar.own");
    assert.deepEqual((await snapshot(player)).own, nightPosition.own);
    const playerIdentity = (await snapshot(player)).own;
    await player.evaluate(() => window.spatialTestSocket.close(4000));
    await player.waitForFunction(
      () =>
        document.querySelector("#app-root").__vue_app__.config.globalProperties
          .$store.state.session.isReconnecting,
    );
    await player.waitForFunction(() => {
      const store =
        document.querySelector("#app-root").__vue_app__.config.globalProperties
          .$store;
      return (
        store.state.spatial.connected &&
        store.state.spatial.snapshot?.participants.some(
          (person) => person.id === store.state.session.playerId,
        )
      );
    });
    assert.deepEqual(
      (await snapshot(player)).own,
      playerIdentity,
      "Player reconnect must restore position",
    );
    const keeperIdentity = (await snapshot(host)).own;
    const keeperSeats = (await snapshot(host)).seats;
    await host.evaluate(() => window.spatialTestSocket.close(4000));
    await host.waitForFunction(
      () =>
        document.querySelector("#app-root").__vue_app__.config.globalProperties
          .$store.state.session.isReconnecting,
    );
    await host.waitForFunction(() => {
      const store =
        document.querySelector("#app-root").__vue_app__.config.globalProperties
          .$store;
      return (
        store.state.spatial.connected &&
        store.state.spatial.snapshot?.participants.some(
          (person) => person.id === "host",
        )
      );
    });
    assert.deepEqual(
      (await snapshot(host)).own,
      keeperIdentity,
      "Keeper reconnect must restore position",
    );
    assert.deepEqual(
      (await snapshot(host)).seats,
      keeperSeats,
      "Keeper reconnect must not erase seat claims",
    );
    assert.equal(unexpected.length, 0, unexpected.map(String).join("\n"));
    assert.equal(errors.length, 0, errors.join("\n"));
    console.log(
      "Production UI: persistent room, Keeper/player movement, seat-claim admission, shortcuts, focus/dialog/night suspension, embedded Logbook and reconnect passed.",
    );
  } catch (error) {
    console.error(error);
    console.error({
      errors,
      unexpected: unexpected.map(String),
      states: await Promise.all(
        browser?.contexts().flatMap((context) =>
          context.pages().map((page) =>
            page.evaluate(() => {
              const store =
                document.querySelector("#app-root").__vue_app__.config
                  .globalProperties.$store;
              return {
                spatial: store.state.spatial,
                audio: store.state.audio,
                sessionId: store.state.session.sessionId,
              };
            }),
          ),
        ) || [],
      ),
      pages: await Promise.all(
        browser
          ?.contexts()
          .flatMap((context) =>
            context.pages().map((page) => page.locator("body").innerText()),
          ) || [],
      ),
      logs,
    });
    throw error;
  } finally {
    const relayExited = new Promise((resolve) => {
      if (relay.exitCode !== null || relay.signalCode !== null) resolve();
      else relay.once("exit", resolve);
    });
    relay.kill("SIGTERM");
    await browser?.close();
    await vite?.close();
    preview.closeAllConnections();
    await new Promise((resolve) => preview.close(resolve));
    await relayExited;
  }
}

async function verifyMainRoom(host, player) {
  const state = (page) =>
    page.evaluate(() =>
      JSON.parse(
        JSON.stringify(
          document.querySelector("#app-root").__vue_app__.config
            .globalProperties.$store.state.spatial.snapshot,
        ),
      ),
    );
  const camera = (page) =>
    page.evaluate(() => {
      const rect = (selector) =>
        document.querySelector(selector).getBoundingClientRect();
      const map = rect(".spatial-map"),
        avatar = rect(".spatial-avatar.own"),
        circle = rect(".spatial-circle");
      return {
        map: { width: map.width, height: map.height },
        avatar: {
          x: avatar.left + avatar.width / 2 - map.left,
          y: avatar.top + avatar.height / 2 - map.top,
        },
        circle: {
          x: circle.left + circle.width / 2 - map.left,
          y: circle.top + circle.height / 2 - map.top,
          width: circle.width,
        },
        radius: rect(".personal-radius").width,
        worldWidth: rect(".spatial-world").width,
      };
    });
  await host.waitForTimeout(200);
  let view = await camera(host);
  assert.ok(
    Math.abs(view.avatar.x - view.map.width / 2) < 2 &&
      Math.abs(view.avatar.y - view.map.height / 2) < 2,
    `Camera must follow local avatar: ${JSON.stringify(view)}`,
  );
  assert.ok(
    view.worldWidth > view.map.width,
    "World must exceed the camera viewport",
  );
  assert.ok(
    Math.abs(view.radius / view.circle.width - 1 / 3) < 0.01,
    "Personal diameter is exactly one third of the central circle",
  );
  await host.bringToFront();
  await host.keyboard.down("ArrowLeft");
  await host.waitForFunction(
    () =>
      document
        .querySelector("#app-root")
        .__vue_app__.config.globalProperties.$store.state.spatial.snapshot.participants.find(
          (p) => p.id === "host",
        ).x <= 1,
    null,
    { timeout: 15000 },
  );
  await host.keyboard.up("ArrowLeft");
  await host.waitForTimeout(200);
  view = await camera(host);
  assert.ok(
    Math.abs(view.avatar.x - view.map.width / 2) < 2,
    "Camera must keep the avatar centered even at the world edge",
  );
  await host.locator("#controls .menu > svg").click();
  await host.locator(".tabs svg[data-icon='book-open']").click();
  const before = (await state(host)).participants.find((p) => p.id === "host");
  await host.keyboard.down("d");
  await host.waitForFunction(
    (x) => {
      const store =
        document.querySelector("#app-root").__vue_app__.config.globalProperties
          .$store;
      return (
        store.state.spatial.snapshot.participants.find((p) => p.id === "host")
          .x >
        x + 10
      );
    },
    before.x,
    { timeout: 4000 },
  );
  await host.keyboard.up("d");
  assert.ok(
    (await state(host)).participants.find((p) => p.id === "host").x >
      before.x + 10,
    "Small top-right menu must not block movement",
  );
  await host.getByText("Call everyone back", { exact: true }).click();
  await player.locator(".circle-call").waitFor();
  const recall = (await state(player)).recall.id;
  await player.evaluate(() =>
    document
      .querySelector("#app-root")
      .__vue_app__.config.globalProperties.$store.commit(
        "toggleModal",
        "reference",
      ),
  );
  assert.ok(
    await player.locator(".circle-call").isVisible(),
    "Recall remains visible through covering dialogs",
  );
  await player.evaluate(() =>
    document
      .querySelector("#app-root")
      .__vue_app__.config.globalProperties.$store.commit("toggleModal"),
  );
  await host.getByText("Start Nomination phase", { exact: true }).click();
  await player.waitForFunction(
    () =>
      document.querySelector("#app-root").__vue_app__.config.globalProperties
        .$store.state.spatial.snapshot.nominations,
  );
  assert.equal(
    (await state(player)).recall.id,
    recall,
    "Nomination is distinct from notification-only recall",
  );
  await host.locator("#controls .menu > svg").click();
  await host.waitForTimeout(250);
  view = await camera(host);
  assert.ok(
    Math.abs(view.circle.x - view.map.width / 2) < 2 &&
      Math.abs(view.circle.y - view.map.height / 2) < 2,
    "Nomination camera must center the circle and Keeper",
  );
  const identity = await player.evaluate(
    () =>
      document.querySelector("#app-root").__vue_app__.config.globalProperties
        .$store.state.session.playerId,
  );
  const locked = (await state(player)).participants.find(
    (p) => p.id === identity,
  );
  await player.bringToFront();
  await player.keyboard.down("w");
  await player.waitForTimeout(250);
  await player.keyboard.up("w");
  assert.deepEqual(
    (await state(player)).participants.find((p) => p.id === identity),
    locked,
    "Nominations must lock movement",
  );
  assert.equal((await state(host)).participants.find((p) => p.keeper).x, 500);
  assert.equal((await state(host)).participants.find((p) => p.keeper).y, 350);
  await host.evaluate(() =>
    document
      .querySelector("#app-root")
      .__vue_app__.config.globalProperties.$store.commit("session/nomination", {
        nomination: [0, 1],
      }),
  );
  await player.waitForSelector("#vote");
  await player.locator("#app").focus();
  await player.keyboard.press("ArrowUp");
  await host.waitForFunction(
    () =>
      document.querySelector("#app-root").__vue_app__.config.globalProperties
        .$store.state.session.votes[0] === true,
  );
  await host.evaluate(() =>
    document
      .querySelector("#app-root")
      .__vue_app__.config.globalProperties.$store.commit("session/nomination"),
  );
  await player.waitForFunction(() => !document.querySelector("#vote"));
  await player.evaluate(() => window.spatialTestSocket.close(4000));
  await player.waitForFunction(() => {
    const { spatial, session } =
      document.querySelector("#app-root").__vue_app__.config.globalProperties
        .$store.state;
    return (
      spatial.connected &&
      spatial.snapshot?.nominations &&
      spatial.snapshot.participants.some((p) => p.id === session.playerId)
    );
  });
  await host.bringToFront();
  await host.locator("#controls .menu > svg").click();
  await host.getByText("End Nomination phase", { exact: true }).click();
  await host.getByText("Clear circle call", { exact: true }).click();
  await host.locator("#controls .menu > svg").click();
  await player.waitForFunction(
    () =>
      !document.querySelector("#app-root").__vue_app__.config.globalProperties
        .$store.state.spatial.snapshot.nominations,
  );
  await player.locator(".chat-controls > summary").click();
  await player
    .getByRole("button", { name: "Call Keeper to chat", exact: true })
    .click();
  await host.locator(".chat-bubble").waitFor();
  assert.ok(
    (await host.locator(".chat-bubble").innerText()).includes("Keeper"),
    "Chat bubble names target",
  );
  await player
    .getByRole("button", { name: "Clear chat call", exact: true })
    .click();
  await host.waitForFunction(() => !document.querySelector(".chat-bubble"));
  await player.locator(".chat-controls > summary").click();
  await player
    .getByRole("checkbox", { name: "Logbook editing", exact: true })
    .check();
  assert.equal(
    await player
      .locator("#townsquare")
      .getAttribute("class")
      .then((s) => s.includes("editing-disabled")),
    false,
  );
  await player
    .getByRole("checkbox", { name: "Logbook editing", exact: true })
    .uncheck();
  await player.bringToFront();
  const touchBefore = (await state(player)).participants.find(
    (p) => p.id === identity,
  );
  await player.getByRole("button", { name: "Move right", exact: true }).focus();
  await player.keyboard.press("Enter");
  await player.waitForFunction(
    ({ identity, x }) =>
      document
        .querySelector("#app-root")
        .__vue_app__.config.globalProperties.$store.state.spatial.snapshot.participants.find(
          (person) => person.id === identity,
        ).x > x,
    { identity, x: touchBefore.x },
  );
  assert.ok(
    (await state(player)).participants.find((p) => p.id === identity).x >
      touchBefore.x,
    "Keyboard-accessible touch controls must move",
  );
  await host.bringToFront();
  await host.screenshot({
    path: "/Users/andrew/.copilot/session-state/ed910ea5-5fb3-4ae3-a2b8-98801ae404d8/files/m4-room.png",
  });
  console.log(
    "M4 browser: persistent embedded Logbook, camera, radius ratio, movement through menus, nomination recall/lock/reconnect, overlay circle call, chat bubbles and touch controls passed.",
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
