import { Device } from "mediasoup-client";

let token;
let device;
let send;
let recv;
let context;
let oscillator;
let microphone;
let sourceAnalyser;
const subscriptions = new Map();

async function rpc(method, params = {}) {
  const response = await fetch("/rpc", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ method, params }),
  });
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error);
    error.status = response.status;
    throw error;
  }
  return result;
}

function connect(transport) {
  transport.on("connect", ({ dtlsParameters }, callback, errback) => {
    rpc("connectTransport", { transportId: transport.id, dtlsParameters }).then(
      callback,
      errback,
    );
  });
}

async function start(credential, frequency) {
  token = credential;
  const joined = await rpc("join");
  device = new Device();
  await device.load({ routerRtpCapabilities: joined.rtpCapabilities });
  send = device.createSendTransport(
    await rpc("createTransport", { direction: "send" }),
  );
  recv = device.createRecvTransport(
    await rpc("createTransport", { direction: "recv" }),
  );
  connect(send);
  connect(recv);
  send.on("produce", ({ kind, rtpParameters }, callback, errback) => {
    rpc("produce", { transportId: send.id, kind, rtpParameters }).then(
      callback,
      errback,
    );
  });
  context = new AudioContext();
  await context.resume();
  oscillator = context.createOscillator();
  oscillator.frequency.value = frequency;
  const destination = context.createMediaStreamDestination();
  oscillator.connect(destination);
  sourceAnalyser = context.createAnalyser();
  oscillator.connect(sourceAnalyser);
  oscillator.start();
  microphone = destination.stream.getAudioTracks()[0];
  const producer = await send.produce({
    track: microphone,
    codecOptions: {
      opusDtx: false,
      opusStereo: false,
      opusMaxAverageBitrate: 32000,
    },
  });
  return {
    identity: joined.identity,
    producerId: producer.id,
    recvId: recv.id,
    sendId: send.id,
  };
}

async function subscribe(producerId, resume = true) {
  const { epoch } = await rpc("join");
  const options = await rpc("consume", {
    transportId: recv.id,
    producerId,
    rtpCapabilities: device.rtpCapabilities,
    epoch,
  });
  const consumer = await recv.consume(options);
  const stream = new MediaStream([consumer.track]);
  const audio = document.createElement("audio");
  audio.srcObject = stream;
  // A silent HTML renderer activates Chromium's remote decoder.
  audio.volume = 0;
  document.body.append(audio);
  await audio.play();
  const source = context.createMediaStreamSource(stream);
  const analyser = context.createAnalyser();
  analyser.fftSize = 2048;
  const gain = context.createGain();
  gain.gain.value = options.gain;
  source.connect(gain).connect(analyser).connect(context.destination);
  subscriptions.set(options.id, { consumer, analyser, gain, source, audio });
  if (resume)
    await rpc("resume", { consumerId: consumer.id, epoch: options.epoch });
  return options;
}

async function snapshot(id) {
  const entry = subscriptions.get(id);
  const stats = await entry.consumer.getStats();
  let packets = 0;
  let bytes = 0;
  let inbound;
  for (const report of stats.values()) {
    if (report.type === "inbound-rtp") {
      inbound = report;
      packets += report.packetsReceived || 0;
      bytes += report.bytesReceived || 0;
    }
  }
  const samples = new Float32Array(entry.analyser.fftSize);
  entry.analyser.getFloatTimeDomainData(samples);
  const rms = Math.sqrt(
    samples.reduce((sum, value) => sum + value * value, 0) / samples.length,
  );
  return {
    packets,
    bytes,
    rms,
    inbound,
    audioContextTime: context.currentTime,
    audioContextState: context.state,
    trackMuted: entry.consumer.track.muted,
  };
}

async function attempt(method, params) {
  try {
    return { status: 200, result: await rpc(method, params) };
  } catch (error) {
    if (!error.status) throw error;
    return { status: error.status, error: error.message };
  }
}

async function hostileSubscribe(producerId, epoch) {
  return attempt("consume", {
    transportId: recv.id,
    producerId,
    rtpCapabilities: device.rtpCapabilities,
    epoch,
    identity: "proof-room:keeper",
    keeper: true,
  });
}

async function stop() {
  for (const entry of subscriptions.values()) {
    entry.consumer.close();
    entry.audio.pause();
    entry.audio.srcObject = null;
    entry.audio.remove();
    entry.source.disconnect();
    entry.gain.disconnect();
    entry.analyser.disconnect();
  }
  subscriptions.clear();
  send?.close();
  recv?.close();
  oscillator?.stop();
  microphone?.stop();
  await context?.close();
}

function setGain(id, value) {
  if (!Number.isFinite(value) || value < 0 || value > 1)
    throw new TypeError("Invalid gain");
  subscriptions.get(id).gain.gain.value = value;
}

async function sourceSnapshot() {
  const samples = new Float32Array(sourceAnalyser.fftSize);
  sourceAnalyser.getFloatTimeDomainData(samples);
  const stats = await send.getStats();
  return {
    rms: Math.sqrt(
      samples.reduce((sum, value) => sum + value * value, 0) / samples.length,
    ),
    sources: [...stats.values()].filter(
      (report) => report.type === "media-source",
    ),
    enabled: microphone.enabled,
    muted: microphone.muted,
    time: context.currentTime,
  };
}

window.proof = {
  start,
  subscribe,
  snapshot,
  attempt,
  hostileSubscribe,
  setGain,
  sourceSnapshot,
  stop,
};
