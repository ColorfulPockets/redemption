const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { build } = require("esbuild");
const { chromium } = require("playwright");
const mediasoup = require("mediasoup");
const { MediaController, AdmissionError } = require("./controller.cjs");

const GRACE_MS = 750;
const WINDOW_MS = 1000;
const members = [
  { id: "proof-room:alice", audio: true },
  { id: "proof-room:bob", audio: true },
  { id: "proof-room:keeper", audio: true, keeper: true },
  { id: "proof-room:spectator", audio: false },
];
const [alice, bob, keeper] = members.map((member) => member.id);
const day = (keeperX = 500) => ({
  phase: "day",
  radius: 60,
  circle: { x: 0, y: 0, radius: 100 },
  positions: {
    [alice]: { x: 0, y: 0 },
    [bob]: { x: 20, y: 0 },
    [keeper]: { x: keeperX, y: 0 },
    [members[3].id]: { x: 0, y: 0 },
  },
  whispers: [],
  wakeGroup: [],
});

async function serve(controller, script, failures, denials) {
  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === "GET" && req.url === "/") {
        res.setHeader("Content-Type", "text/html");
        res.end(
          '<!doctype html><title>Mediasoup M0 synthetic-audio proof</title><p>Placeholder test page; no microphone or camera access.</p><script src="/client.js"></script>',
        );
        return;
      }
      if (req.method === "GET" && req.url === "/client.js") {
        res.setHeader("Content-Type", "text/javascript");
        res.end(script);
        return;
      }
      if (req.method === "GET" && req.url === "/favicon.ico") {
        res.statusCode = 204;
        res.end();
        return;
      }
      if (req.method !== "POST" || req.url !== "/rpc") {
        throw new AdmissionError(404, "NOT_FOUND");
      }
      if (req.headers.origin !== `http://127.0.0.1:${server.address().port}`) {
        throw new AdmissionError(403, "ORIGIN_DENIED");
      }
      const chunks = [];
      let length = 0;
      for await (const chunk of req) {
        length += chunk.length;
        if (length > 65536) throw new AdmissionError(413, "REQUEST_TOO_LARGE");
        chunks.push(chunk);
      }
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString());
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        throw new AdmissionError(400, "INVALID_JSON");
      }
      if (
        !body ||
        typeof body.method !== "string" ||
        !body.params ||
        typeof body.params !== "object" ||
        Array.isArray(body.params)
      ) {
        throw new AdmissionError(400, "INVALID_REQUEST");
      }
      const token = req.headers.authorization?.replace(/^Bearer /, "");
      const result = await controller.request(token, body.method, body.params);
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(result));
    } catch (error) {
      if (error instanceof AdmissionError) {
        denials.push(error.code);
      } else {
        failures.push(error);
        console.error("Prototype media request failed:", error);
      }
      res.statusCode = error instanceof AdmissionError ? error.status : 500;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          error: error instanceof AdmissionError ? error.code : "MEDIA_FAILURE",
        }),
      );
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return server;
}

async function main() {
  let worker;
  let controller;
  let server;
  let browser;
  const failures = [];
  const denials = [];
  const measurements = [];
  try {
    worker = await mediasoup.createWorker({ logLevel: "error" });
    worker.on("died", (error) => {
      failures.push(error);
      console.error("Mediasoup worker died:", error);
    });
    const router = await worker.createRouter({
      mediaCodecs: [
        {
          kind: "audio",
          mimeType: "audio/opus",
          clockRate: 48000,
          channels: 2,
        },
      ],
    });
    controller = new MediaController(router, members);
    await controller.setPolicy(day());
    assert.throws(
      () => controller.issueCredential(members[3].id),
      /INELIGIBLE_MEMBER/,
    );
    assert.throws(
      () => controller.issueCredential("other-room:alice"),
      /INELIGIBLE_MEMBER/,
    );
    const expired = controller.issueCredential(alice, 1);
    await delay(5);
    assert.throws(() => controller.authenticate(expired), /INVALID_CREDENTIAL/);
    assert.throws(
      () => controller.authenticate("forged-token"),
      /INVALID_CREDENTIAL/,
    );
    const bundle = await build({
      entryPoints: [path.join(__dirname, "browser.js")],
      bundle: true,
      write: false,
      platform: "browser",
      format: "iife",
    });
    server = await serve(
      controller,
      bundle.outputFiles[0].text,
      failures,
      denials,
    );
    const url = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({
      ...(process.env.CHROME_EXECUTABLE
        ? { executablePath: process.env.CHROME_EXECUTABLE }
        : {}),
      headless: true,
      args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"],
    });
    const pages = new Map();
    const peers = new Map();
    const issued = new Map();
    for (const [index, id] of [alice, bob, keeper].entries()) {
      const context = await browser.newContext();
      const page = await context.newPage();
      page.on("pageerror", (error) => {
        failures.push(error);
        console.error("Prototype browser error:", error);
      });
      await page.goto(url);
      await page.waitForFunction(() => !!window.proof);
      pages.set(id, page);
      const credential = controller.issueCredential(id, 120_000);
      issued.set(id, credential);
      peers.set(
        id,
        await page.evaluate(
          ({ credential, frequency }) =>
            window.proof.start(credential, frequency),
          { credential, frequency: 440 + index * 220 },
        ),
      );
      assert.equal(peers.get(id).identity, id);
    }
    for (const token of ["forged-token", expired]) {
      const status = await pages.get(alice).evaluate(async (token) => {
        const response = await fetch("/rpc", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            method: "join",
            params: { identity: "proof-room:keeper" },
          }),
        });
        return response.status;
      }, token);
      assert.equal(
        status,
        401,
        "Forged and expired admission credentials must fail over HTTP",
      );
    }
    const subscribe = (listener, source) =>
      pages
        .get(listener)
        .evaluate(
          (producerId) => window.proof.subscribe(producerId),
          peers.get(source).producerId,
        );
    const snapshot = (listener, id) =>
      pages.get(listener).evaluate((id) => window.proof.snapshot(id), id);
    const denied = async (listener, source, count = 5) => {
      const before = controller.consumers.size;
      for (let attempt = 0; attempt < count; attempt++) {
        const result = await pages
          .get(listener)
          .evaluate(
            ({ producerId, epoch }) =>
              window.proof.hostileSubscribe(producerId, epoch),
            {
              producerId: peers.get(source).producerId,
              epoch: controller.epoch,
            },
          );
        assert.deepEqual(result, { status: 403, error: "MEDIA_DENIED" });
      }
      assert.equal(
        controller.consumers.size,
        before,
        "Denied requests must not create server consumers",
      );
    };
    const measure = async (label, listener, subscription, allowed) => {
      await delay(GRACE_MS);
      const before = await snapshot(listener, subscription.id);
      await delay(WINDOW_MS);
      const after = await snapshot(listener, subscription.id);
      const result = {
        label,
        packets: after.packets - before.packets,
        bytes: after.bytes - before.bytes,
        rms: Number(after.rms.toFixed(6)),
        audioContextState: after.audioContextState,
        trackMuted: after.trackMuted,
        contextElapsed: after.audioContextTime - before.audioContextTime,
      };
      console.log(JSON.stringify(result));
      if (allowed) {
        if (after.rms <= 0.005) console.log("Decoder report:", after.inbound);
        assert.ok(result.packets >= 10, `${label}: real inbound RTP required`);
        assert.ok(
          result.bytes > 0 && after.rms > 0.005,
          `${label}: decoded audio required`,
        );
      } else {
        assert.equal(result.packets, 0, `${label}: no new RTP after grace`);
        assert.equal(
          result.bytes,
          0,
          `${label}: no new audio bytes after grace`,
        );
        assert.ok(after.rms < 0.0001, `${label}: decoded audio must stop`);
      }
      measurements.push(result);
      return after;
    };

    const ab = await subscribe(bob, alice);
    await subscribe(alice, bob);
    const synthetic = await pages
      .get(alice)
      .evaluate(() => window.proof.sourceSnapshot());
    assert.ok(
      synthetic.rms > 0.5 && synthetic.sources[0].totalAudioEnergy > 0,
      "Synthetic publisher must generate real non-silent audio",
    );
    await measure("day authorized Alice to Bob", bob, ab, true);
    await denied(keeper, alice);
    await denied(alice, keeper);

    const moved = day();
    moved.positions[bob] = { x: 300, y: 0 };
    const previousEpoch = controller.epoch;
    await controller.setPolicy(moved);
    await denied(bob, alice);
    await measure(
      "proximity revocation despite ignored client closure",
      bob,
      ab,
      false,
    );
    const stale = await pages
      .get(bob)
      .evaluate(
        ({ producerId, epoch }) =>
          window.proof.hostileSubscribe(producerId, epoch),
        {
          producerId: peers.get(alice).producerId,
          epoch: previousEpoch,
        },
      );
    assert.deepEqual(stale, { status: 409, error: "STALE_EPOCH" });

    await controller.setPolicy(day(30));
    const regrant = await subscribe(bob, alice);
    await measure("proximity regrant", bob, regrant, true);
    const publicAlice = await subscribe(keeper, alice);
    const publicBob = await subscribe(keeper, bob);
    const background = await subscribe(alice, keeper);
    const normal = await measure(
      "ordinary circle background before whisper",
      alice,
      background,
      true,
    );
    const whisper = day(30);
    whisper.whispers = [[alice, bob]];
    await controller.setPolicy(whisper);
    // The hostile listener deliberately keeps its old receiver open.
    await denied(keeper, alice);
    await denied(keeper, bob);
    await measure(
      "whisper revokes Alice to outsider",
      keeper,
      publicAlice,
      false,
    );
    await measure("whisper revokes Bob to outsider", keeper, publicBob, false);
    await measure("whisper partner remains audible", bob, regrant, true);
    await pages.get(alice).evaluate(async (id) => {
      // Gain is presentation only; existing authorized receivers need updates too.
      await window.proof.setGain(id, 10 ** (-18 / 20));
    }, background.id);
    const quiet = await measure(
      "asymmetric whisper background remains audible",
      alice,
      background,
      true,
    );
    assert.ok(
      quiet.rms / normal.rms > 0.1 && quiet.rms / normal.rms < 0.16,
      "Whisper background should be approximately -18 dB",
    );

    const night = { ...day(500), phase: "night" };
    await controller.setPolicy(night);
    await denied(bob, alice);
    await measure("night closes former whisper", bob, regrant, false);
    await measure("night closes background", alice, background, false);
    night.wakeGroup = [alice, keeper];
    await controller.setPolicy(night);
    const wakeAlice = await subscribe(keeper, alice);
    const wakeKeeper = await subscribe(alice, keeper);
    await measure(
      "private wake Alice to distant Keeper",
      keeper,
      wakeAlice,
      true,
    );
    await measure("private wake Keeper to Alice", alice, wakeKeeper, true);
    await denied(bob, alice);
    await denied(bob, keeper);
    await denied(alice, bob);
    night.wakeGroup = [alice, bob, keeper];
    await controller.setPolicy(night);
    const multi = await subscribe(bob, alice);
    await measure("multiple-player wake group", bob, multi, true);
    night.wakeGroup = [bob, keeper];
    await controller.setPolicy(night);
    await measure("wake membership removal", keeper, wakeAlice, false);
    await denied(alice, keeper);
    await denied(keeper, alice);
    await controller.setPolicy(day());
    const restored = await subscribe(bob, alice);
    await measure("day restoration", bob, restored, true);
    await denied(alice, keeper);

    await controller.setPolicy(day(30));
    const prepared = await pages
      .get(keeper)
      .evaluate(
        (producerId) => window.proof.subscribe(producerId, false),
        peers.get(bob).producerId,
      );
    await measure("server consumer starts paused", keeper, prepared, false);
    await controller.setPolicy({ ...day(30), phase: "night" });
    const lateResume = await pages
      .get(keeper)
      .evaluate(
        ({ consumerId, epoch }) =>
          window.proof.attempt("resume", { consumerId, epoch }),
        {
          consumerId: prepared.id,
          epoch: prepared.epoch,
        },
      );
    assert.deepEqual(lateResume, { status: 409, error: "STALE_EPOCH" });
    const retryResume = await pages
      .get(keeper)
      .evaluate(
        ({ consumerId, epoch }) =>
          window.proof.attempt("resume", { consumerId, epoch }),
        {
          consumerId: prepared.id,
          epoch: controller.epoch,
        },
      );
    assert.deepEqual(retryResume, { status: 403, error: "CONSUMER_OWNERSHIP" });
    await measure(
      "late resume cannot restore night audio",
      keeper,
      prepared,
      false,
    );
    await controller.setPolicy(day());
    const finalRegrant = await subscribe(bob, alice);

    const forgedTransport = await pages
      .get(bob)
      .evaluate(
        (transportId) =>
          window.proof.attempt("connectTransport", {
            transportId,
            dtlsParameters: {},
          }),
        peers.get(alice).sendId,
      );
    assert.deepEqual(forgedTransport, {
      status: 403,
      error: "TRANSPORT_OWNERSHIP",
    });
    const forgedResume = await pages
      .get(keeper)
      .evaluate(
        ({ consumerId, epoch }) =>
          window.proof.attempt("resume", { consumerId, epoch }),
        {
          consumerId: finalRegrant.id,
          epoch: controller.epoch,
        },
      );
    assert.deepEqual(forgedResume, {
      status: 403,
      error: "CONSUMER_OWNERSHIP",
    });
    const video = await pages
      .get(bob)
      .evaluate(
        (transportId) =>
          window.proof.attempt("produce", {
            transportId,
            kind: "video",
            rtpParameters: {},
          }),
        peers.get(bob).sendId,
      );
    assert.deepEqual(video, { status: 403, error: "AUDIO_ONLY" });
    const forgedPolicy = await pages
      .get(keeper)
      .evaluate(() =>
        window.proof.attempt("setPolicy", { phase: "day", keeper: true }),
      );
    assert.deepEqual(forgedPolicy, { status: 400, error: "UNKNOWN_METHOD" });
    await controller.revokeMember(alice);
    assert.throws(
      () => controller.authenticate(issued.get(alice)),
      /INVALID_CREDENTIAL/,
    );
    await measure(
      "membership revocation closes published audio",
      bob,
      finalRegrant,
      false,
    );
    await pages.get(alice).evaluate(() => window.proof.stop());
    const reconnected = await pages
      .get(alice)
      .evaluate(
        (credential) => window.proof.start(credential, 440),
        controller.issueCredential(alice, 60_000),
      );
    assert.equal(
      reconnected.identity,
      alice,
      "Reconnect preserves identity, not seat index",
    );
    assert.notEqual(reconnected.producerId, peers.get(alice).producerId);
    peers.set(alice, reconnected);
    const afterReconnect = await subscribe(bob, alice);
    await measure(
      "fresh admission with stable identity",
      bob,
      afterReconnect,
      true,
    );
    assert.equal(
      failures.length,
      0,
      "No unexpected server, worker or browser failures",
    );
    console.log(
      JSON.stringify({
        result: "PASS",
        mediasoup: mediasoup.version,
        browser: browser.version(),
        participants: 3,
        graceMs: GRACE_MS,
        measurementWindowMs: WINDOW_MS,
        denialCounts: Object.fromEntries(
          [...new Set(denials)].map((code) => [
            code,
            denials.filter((entry) => entry === code).length,
          ]),
        ),
        measurements: measurements.length,
      }),
    );
    for (const page of pages.values())
      await page.evaluate(() => window.proof.stop());
  } finally {
    if (browser) await browser.close();
    if (controller) controller.close();
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    worker?.close();
  }
}

main().catch((error) => {
  console.error("Mediasoup authorization proof FAILED:", error);
  process.exitCode = 1;
});
