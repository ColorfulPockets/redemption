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
          const Peer = window.RTCPeerConnection;
          window.RTCPeerConnection = class extends Peer {
            constructor(...args) {
              super(...args);
              window.audioTestPeers.push(this);
            }
          };
          const Context = window.AudioContext;
          window.AudioContext = class extends Context {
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
        "Introduction must not be clipped",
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
    await host.getByRole("button", { name: /Spatial preview/ }).click();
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
    await player.getByRole("button", { name: /Spatial preview/ }).click();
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
    const hostBefore = await snapshot(host);
    await host.bringToFront();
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
    await player.getByRole("button", { name: "Logbook", exact: true }).click();
    assert.equal(await player.locator(".spatial-room").count(), 0);
    assert.equal(await player.locator("#townsquare").isVisible(), true);
    await player.getByRole("button", { name: /Spatial preview/ }).click();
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
      "Production UI: Keeper/player movement, seat-claim admission, shortcuts, focus/dialog/night suspension, Logbook return and reconnect passed.",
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

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
