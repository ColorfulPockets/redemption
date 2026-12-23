const assert = require("node:assert/strict");

async function audioState(page) {
  return page.evaluate(() =>
    JSON.parse(
      JSON.stringify(
        document.querySelector("#app-root").__vue_app__.config.globalProperties
          .$store.state.audio,
      ),
    ),
  );
}

async function receiveSnapshot(page) {
  return page.evaluate(async () => {
    const reports = [];
    for (const peer of window.audioTestPeers) {
      for (const report of (await peer.getStats()).values()) {
        if (report.type === "inbound-rtp" && report.kind === "audio") {
          const source = window.audioTestSources.find(({ stream }) =>
            stream
              .getTracks()
              .some((track) => track.id === report.trackIdentifier),
          );
          let rms = 0;
          if (source) {
            const values = new Float32Array(source.analyser.fftSize);
            source.analyser.getFloatTimeDomainData(values);
            rms = Math.sqrt(
              values.reduce((sum, value) => sum + value * value, 0) /
                values.length,
            );
          }
          reports.push({
            ssrc: report.ssrc,
            packets: report.packetsReceived || 0,
            bytes: report.bytesReceived || 0,
            rms,
          });
        }
      }
    }
    return reports;
  });
}

async function rpc(page, method, params = {}) {
  return page.evaluate(
    ({ method, params }) =>
      new Promise((resolve) => {
        const requestId = `verification-${crypto.randomUUID()}`;
        const socket = window.spatialTestSocket;
        const timer = setTimeout(() => {
          socket.removeEventListener("message", receive);
          resolve({ error: { code: "TEST_TIMEOUT" } });
        }, 10000);
        function receive(event) {
          const [command, payload] = JSON.parse(event.data);
          if (command !== "audioResponse" || payload.requestId !== requestId)
            return;
          clearTimeout(timer);
          socket.removeEventListener("message", receive);
          resolve(payload);
        }
        socket.addEventListener("message", receive);
        socket.send(
          JSON.stringify(["audioRequest", { requestId, method, params }]),
        );
      }),
    { method, params },
  );
}

async function stateSize(page, count) {
  await page.waitForFunction(
    (count) =>
      document.querySelector("#app-root").__vue_app__.config.globalProperties
        .$store.state.audio.snapshot?.whispers.active.length === count,
    count,
  );
}

async function verifyAudio({ host, player, createPage }) {
  const pages = [host, player];
  for (const seat of [1, 2, 3]) {
    console.log(`M2 browser: admitting seat ${seat}`);
    const page = await createPage();
    await page.evaluate(() => {
      const store =
        document.querySelector("#app-root").__vue_app__.config.globalProperties
          .$store;
      store.commit("session/setSpectator", true);
      store.commit("session/setSessionId", "spatialui");
    });
    await page.waitForFunction(
      () =>
        document.querySelector("#app-root").__vue_app__.config.globalProperties
          .$store.state.players.players.length === 5,
    );
    await page.evaluate(
      (seat) =>
        document
          .querySelector("#app-root")
          .__vue_app__.config.globalProperties.$store.commit(
            "session/claimSeat",
            seat,
          ),
      seat,
    );
    await page.waitForFunction(() => {
      const store =
        document.querySelector("#app-root").__vue_app__.config.globalProperties
          .$store;
      return store.state.players.players.some(
        (person) => person.id === store.state.session.playerId,
      );
    });
    await page.waitForSelector(".spatial-avatar.own");
    pages.push(page);
  }
  await moveTo(pages[3], { x: 520, y: 350 });
  await moveTo(pages[1], { x: 510, y: 390 });
  await moveTo(pages[4], { x: 535, y: 395 });
  for (const page of pages) {
    console.log(`M2 browser: joining audio ${pages.indexOf(page)}`);
    await page.bringToFront();
    await page.getByRole("button", { name: "Join audio", exact: true }).click();
    await page
      .getByRole("button", { name: "Unmute microphone", exact: true })
      .waitFor();
    assert.equal(
      (await audioState(page)).muted,
      true,
      "Microphones must start muted",
    );
    await page
      .getByRole("button", { name: "Unmute microphone", exact: true })
      .click();
    await page.waitForFunction(
      () =>
        document.querySelector("#app-root").__vue_app__.config.globalProperties
          .$store.state.audio.muted === false,
    );
  }
  await host.waitForTimeout(2000);
  await host.bringToFront();
  for (let attempt = 0; attempt < 20; attempt++) {
    if (
      (await receiveSnapshot(host)).filter((entry) => entry.rms > 0.005)
        .length === 4
    )
      break;
    await host.waitForTimeout(500);
  }
  const before = await receiveSnapshot(host);
  await host.waitForTimeout(1000);
  const after = await receiveSnapshot(host);
  const flowing = after.filter((report) => {
    const previous = before.find((entry) => entry.ssrc === report.ssrc);
    return (
      previous &&
      report.packets - previous.packets >= 10 &&
      report.bytes > previous.bytes &&
      report.rms > 0.005
    );
  });
  assert.equal(
    flowing.length,
    4,
    JSON.stringify({
      before,
      after,
      states: await Promise.all(pages.map(audioState)),
    }),
  );
  const levels = await audioState(host);
  assert.ok(
    levels.inputLevel > 0.1,
    "Input-level meter must detect the unmuted synthetic microphone",
  );
  assert.equal(
    Object.values(levels.speaking).filter(Boolean).length,
    4,
    "Authorized speakers must have speaking indicators",
  );
  console.log(
    "M2 real audio: five synthetic publishers, central-circle forwarding and decoded audio passed.",
  );
  const publicConsume = await pages[2].evaluate(
    () =>
      window.audioTestMessages.find(
        ([command, payload]) =>
          command === "audioRequest" && payload.method === "consume",
      )[1].params,
  );
  const hostProducer = await host.evaluate(() => {
    const request = window.audioTestMessages.find(
      ([command, payload]) =>
        command === "audioRequest" && payload.method === "produce",
    )[1];
    return window.audioTestMessages.find(
      ([command, payload]) =>
        command === "audioResponse" && payload.requestId === request.requestId,
    )[1].result.id;
  });
  await host
    .getByRole("button", { name: "Invite Player 3 to whisper", exact: true })
    .click();
  await pages[3].getByRole("button", { name: "Decline", exact: true }).click();
  assert.equal(
    (await audioState(host)).snapshot.whispers.active.length,
    0,
    "An invitation alone never changes routing",
  );
  await host
    .getByRole("button", { name: "Invite Player 3 to whisper", exact: true })
    .click();
  await pages[3].getByRole("button", { name: "Accept", exact: true }).click();
  await stateSize(host, 2);
  await player
    .getByRole("button", { name: "Invite Player 4 to whisper", exact: true })
    .click();
  await pages[4].getByRole("button", { name: "Accept", exact: true }).click();
  await stateSize(host, 4);
  await host.waitForTimeout(1200);
  assert.equal(
    (await audioState(pages[2])).snapshot.producers.length,
    0,
    "Public outsider must not receive any whisper publisher",
  );
  const partner = (await audioState(host)).snapshot.producers;
  assert.equal(
    partner.length,
    2,
    "Whisper listener receives their partner plus public outsider",
  );
  assert.ok(
    partner.some((entry) => Math.abs(entry.gainDb + 18) < 0.001),
    "Public-circle background must be -18 dB",
  );
  const playbackHandle = await host.waitForFunction(
    () => {
      const playback = window.audioTestGains.map(({ gain, analyser }) => {
        const values = new Float32Array(analyser.fftSize);
        analyser.getFloatTimeDomainData(values);
        return {
          gain: gain.gain.value,
          rms: Math.sqrt(
            values.reduce((sum, value) => sum + value * value, 0) /
              values.length,
          ),
        };
      });
      return (
        playback.some(
          (entry) =>
            Math.abs(entry.gain - 10 ** (-18 / 20)) < 0.005 &&
            entry.rms > 0.005,
        ) &&
        playback.some(
          (entry) => Math.abs(entry.gain - 1) < 0.005 && entry.rms > 0.1,
        ) &&
        playback
      );
    },
    null,
    { timeout: 10000 },
  );
  const playback = await playbackHandle.jsonValue();
  await playbackHandle.dispose();
  const background = playback.find(
    (entry) =>
      Math.abs(entry.gain - 10 ** (-18 / 20)) < 0.005 && entry.rms > 0.005,
  );
  const conversation = playback.find(
    (entry) => Math.abs(entry.gain - 1) < 0.005 && entry.rms > 0.1,
  );
  assert.ok(
    background && conversation,
    "Both partner and attenuated background must decode through the actual playback graph",
  );
  assert.ok(
    Math.abs(20 * Math.log10(background.rms / conversation.rms) + 18) < 2,
    "Measured decoded background must be -18 dB relative to the whisper partner",
  );
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await rpc(pages[2], "consume", {
      ...publicConsume,
      producerId: hostProducer,
      epoch: (await audioState(pages[2])).snapshot.epoch,
      owner: "host",
      keeper: true,
    });
    assert.equal(
      response.error?.code,
      "MEDIA_DENIED",
      "Hostile resubscription cannot recover private audio",
    );
  }
  const silenceBefore = await receiveSnapshot(pages[2]);
  await host.waitForTimeout(1000);
  const silenceAfter = await receiveSnapshot(pages[2]);
  for (const current of silenceAfter) {
    const previous = silenceBefore.find((entry) => entry.ssrc === current.ssrc);
    assert.equal(
      current.packets - (previous?.packets || 0),
      0,
      "Revoked outsider receives zero new packets",
    );
    assert.equal(
      current.bytes - (previous?.bytes || 0),
      0,
      "Revoked outsider receives zero new bytes",
    );
    assert.ok(current.rms < 0.0001, "Revoked outsider decodes silence");
  }
  await host.getByRole("button", { name: "End whisper", exact: true }).click();
  await stateSize(host, 2);
  assert.equal((await audioState(host)).muted, true);
  assert.equal((await audioState(pages[3])).muted, true);
  await host
    .getByRole("button", { name: "Unmute microphone", exact: true })
    .click();
  await pages[3]
    .getByRole("button", { name: "Unmute microphone", exact: true })
    .click();
  await player
    .getByRole("button", { name: "End whisper", exact: true })
    .click();
  await stateSize(host, 0);
  assert.equal((await audioState(player)).muted, true);
  assert.equal((await audioState(pages[4])).muted, true);
  console.log(
    "M2 real audio: two simultaneous whisper pairs, -18 dB background, outsider silence, hostile subscriptions and fail-safe public transitions passed.",
  );
  await verifyWakeGroups(pages);
  for (const page of pages.slice(2)) await page.context().close();
  await host.waitForTimeout(100);
  await player
    .getByRole("button", { name: "Unmute microphone", exact: true })
    .click();
  await host.evaluate(() => window.spatialTestSocket.close(4000));
  await host.waitForFunction(() => {
    const { audio, spatial } =
      document.querySelector("#app-root").__vue_app__.config.globalProperties
        .$store.state;
    return spatial.connected && audio.joined && audio.listenOnly;
  });
  assert.equal(
    (await audioState(host)).muted,
    true,
    "Reconnect must never republish the microphone",
  );
  console.log(
    "M2 real audio: authenticated reconnect returns listen-only without microphone publication.",
  );
}

async function verifyWakeGroups(pages) {
  const [host, first, second, sleeper] = pages;
  const setNight = (value) =>
    host.evaluate((value) => {
      document
        .querySelector("#app-root")
        .__vue_app__.config.globalProperties.$store.commit(
          "toggleNight",
          value,
        );
    }, value);
  await setNight(true);
  for (const page of pages.slice(1)) {
    await page
      .getByText("Night — you are sleeping.", { exact: false })
      .waitFor();
    assert.equal(await page.locator(".spatial-map").count(), 0);
    await page.waitForFunction(
      () =>
        !document.querySelector("#app-root").__vue_app__.config.globalProperties
          .$store.state.audio.joined,
    );
  }
  await host.getByRole("checkbox", { name: /^Player 1/ }).check();
  await host
    .getByRole("button", { name: "Wake selected players", exact: true })
    .click();
  await first.waitForSelector(".spatial-map");
  await first.getByRole("button", { name: "Join audio", exact: true }).click();
  for (const page of [host, first]) {
    await page
      .getByRole("button", { name: "Unmute microphone", exact: true })
      .click();
    await page.waitForFunction(
      () =>
        !document.querySelector("#app-root").__vue_app__.config.globalProperties
          .$store.state.audio.muted,
    );
  }
  await first.waitForFunction(
    () =>
      document.querySelector("#app-root").__vue_app__.config.globalProperties
        .$store.state.audio.snapshot?.producers.length === 1,
  );
  const before = await receiveSnapshot(first);
  await first.waitForTimeout(1000);
  const after = await receiveSnapshot(first);
  assert.ok(
    after.some(
      (entry) =>
        entry.packets -
          (before.find((p) => p.ssrc === entry.ssrc)?.packets || 0) >=
          10 && entry.rms > 0.005,
    ),
    "The selected player must decode actual private Keeper audio",
  );
  const denied = await rpc(sleeper, "join");
  assert.ok(
    denied.result,
    "Sleepers may establish listen-only membership but receive no media",
  );
  const recv = await rpc(sleeper, "createTransport", { direction: "recv" });
  const producer = (await audioState(first)).snapshot.producers[0];
  const forged = await rpc(sleeper, "consume", {
    transportId: recv.result.id,
    producerId: producer.producerId,
    rtpCapabilities: denied.result.rtpCapabilities,
    epoch: (await audioState(sleeper)).snapshot.epoch,
    wakeGroup: ["host", "sleeper"],
  });
  assert.equal(
    forged.error?.code,
    "MEDIA_DENIED",
    "A sleeper cannot grant themselves wake-group audio",
  );
  await rpc(sleeper, "leave");
  await first.evaluate(() => {
    const store =
      document.querySelector("#app-root").__vue_app__.config.globalProperties
        .$store;
    store.commit("spatial/wake", {
      epoch: store.state.spatial.snapshot.epoch,
      playerIds: [store.state.session.playerId],
    });
  });
  await first.waitForFunction(() =>
    /Keeper/.test(
      document.querySelector("#app-root").__vue_app__.config.globalProperties
        .$store.state.spatial.error,
    ),
  );
  await first.evaluate(() =>
    document
      .querySelector("#app-root")
      .__vue_app__.config.globalProperties.$store.commit(
        "spatial/setError",
        "",
      ),
  );
  await host.getByRole("checkbox", { name: /^Player 1/ }).uncheck();
  await host.getByRole("checkbox", { name: /^Player 2/ }).check();
  await host.getByRole("checkbox", { name: /^Player 3/ }).check();
  await host
    .getByRole("button", { name: "Wake selected players", exact: true })
    .click();
  await first
    .getByText("Night — you are sleeping.", { exact: false })
    .waitFor();
  assert.equal(
    (await audioState(host)).muted,
    true,
    "Group replacement must not leak ongoing private speech",
  );
  for (const page of [second, sleeper]) {
    await page.waitForSelector(".spatial-map");
    await page.getByRole("button", { name: "Join audio", exact: true }).click();
    await page
      .getByRole("button", { name: "Unmute microphone", exact: true })
      .click();
    await page.waitForFunction(
      () =>
        !document.querySelector("#app-root").__vue_app__.config.globalProperties
          .$store.state.audio.muted,
    );
  }
  await host
    .getByRole("button", { name: "Unmute microphone", exact: true })
    .click();
  await second.waitForFunction(
    () =>
      document.querySelector("#app-root").__vue_app__.config.globalProperties
        .$store.state.audio.snapshot?.producers.length === 2,
  );
  await second.waitForTimeout(1000);
  const multiBefore = await receiveSnapshot(second);
  await second.waitForTimeout(1000);
  const multiAfter = await receiveSnapshot(second);
  assert.equal(
    multiAfter.filter(
      (entry) =>
        entry.packets -
          (multiBefore.find((p) => p.ssrc === entry.ssrc)?.packets || 0) >=
          10 && entry.rms > 0.005,
    ).length,
    2,
    "A multi-player wake must decode Keeper and fellow wake-group member",
  );
  await verifyNight(first);
  await host
    .getByRole("button", { name: "Return group to sleep", exact: true })
    .click();
  await second
    .getByText("Night — you are sleeping.", { exact: false })
    .waitFor();
  assert.equal((await audioState(host)).muted, true);
  await host
    .getByRole("button", { name: "Wake selected players", exact: true })
    .click();
  await second.waitForSelector(".spatial-map");
  await second.evaluate(() => window.spatialTestSocket.close(4000));
  await second.waitForFunction(() => {
    const { spatial } =
      document.querySelector("#app-root").__vue_app__.config.globalProperties
        .$store.state;
    return spatial.connected && spatial.snapshot && !spatial.snapshot.awake;
  });
  assert.equal(
    (await audioState(second)).joined,
    false,
    "A reconnecting player must be reauthorized, not automatically awakened",
  );
  await sleeper.reload();
  await sleeper
    .getByText("Night — you are sleeping.", { exact: false })
    .waitFor();
  assert.equal(
    (await audioState(sleeper)).joined,
    false,
    "Browser refresh must not restore wake authorization or microphone publication",
  );
  await host.getByRole("checkbox", { name: /^Player 2/ }).check();
  await host
    .getByRole("button", { name: "Wake selected players", exact: true })
    .click();
  await second.waitForSelector(".spatial-map");
  await host.evaluate(() => window.spatialTestSocket.close(4000));
  await host.waitForFunction(() => {
    const { spatial } =
      document.querySelector("#app-root").__vue_app__.config.globalProperties
        .$store.state;
    return (
      spatial.connected &&
      spatial.snapshot?.participants.some((p) => p.id === "host") &&
      spatial.snapshot.wakeGroup.length === 0
    );
  });
  await sleeper
    .getByText("Night — you are sleeping.", { exact: false })
    .waitFor();
  assert.equal(
    (await audioState(host)).joined,
    false,
    "Keeper reconnect cannot automatically restore night microphone publication",
  );
  await setNight(false);
  await first.waitForSelector(".spatial-map");
  await first.getByRole("button", { name: "Join audio", exact: true }).click();
  await first
    .getByRole("button", { name: "Unmute microphone", exact: true })
    .waitFor();
  assert.equal(
    (await audioState(host)).muted,
    true,
    "Day restoration requires explicit public unmute",
  );
  console.log(
    "M3 real audio: one-on-one and multi-player wakes, sleeper denial, unauthorized wake rejection, group replacement, player refresh/Keeper reconnect and return-to-sleep/day passed.",
  );
}

async function verifyNight(page) {
  await page.waitForTimeout(750);
  const before = await receiveSnapshot(page);
  await page.waitForTimeout(1000);
  const after = await receiveSnapshot(page);
  for (const current of after) {
    const previous = before.find((entry) => entry.ssrc === current.ssrc);
    assert.equal(
      current.packets - (previous?.packets || 0),
      0,
      "Night forwards zero new ordinary audio packets",
    );
    assert.equal(current.bytes - (previous?.bytes || 0), 0);
    assert.ok(current.rms < 0.0001);
  }
  assert.equal((await audioState(page)).joined, false);
  assert.equal((await audioState(page)).muted, true);
  console.log(
    "M2 real audio: night revokes forwarding and cleans up microphone/audio resources.",
  );
}

module.exports = { verifyAudio, verifyNight };

async function moveTo(page, target) {
  for (let sequence = 1; sequence <= 60; sequence++) {
    const position = await page.evaluate(
      ({ target, sequence }) => {
        const store =
          document.querySelector("#app-root").__vue_app__.config
            .globalProperties.$store;
        const snapshot = store.state.spatial.snapshot;
        const own = snapshot.participants.find(
          (p) => p.id === store.state.session.playerId,
        );
        const distance = Math.hypot(target.x - own.x, target.y - own.y);
        if (distance <= 1) return true;
        const step = Math.min(distance, 12);
        store.commit("spatial/move", {
          x: own.x + ((target.x - own.x) * step) / distance,
          y: own.y + ((target.y - own.y) * step) / distance,
          sequence,
          epoch: snapshot.epoch,
        });
        return false;
      },
      { target, sequence },
    );
    if (position) return;
    await page.waitForTimeout(110);
  }
  assert.fail(
    "Could not reach the real server-authorized whisper test position",
  );
}
