import { RECORDING_DURATIONS, WAV_HEADER_BYTES, wavHeader } from "../public/recording-format.js";

const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const positions = ["Dial up", "Dial down", "Crown up", "Crown down", "Crown left", "Crown right", "Unspecified"];
const json = (payload, status, headers = {}) =>
  Response.json(payload, { status, headers: { "Cache-Control": "no-store", ...headers } });
const error = (message, status, headers) => json({ error: message }, status, headers);
const bounded = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const optionalNumber = (value, min, max) => bounded(value, min, max) ? value : null;
const optionalInteger = (value, min, max) => Number.isInteger(value) ? optionalNumber(value, min, max) : null;
const optionalBoolean = (value) => typeof value === "boolean" ? value : null;
const optionalText = (value, maxLength) => typeof value === "string" ? value.trim().slice(0, maxLength) || null : null;

function amplitudeEvidence(input) {
  if (!["strong", "usable", "unresolved"].includes(input?.status)) return null;
  const totalBlocks = optionalInteger(input.totalBlocks, 2, 12);
  if (!totalBlocks) return null;
  if (input.status === "unresolved") return { status: input.status, totalBlocks, reason: optionalText(input.reason, 80) };
  const supportedBlocks = optionalInteger(input.supportedBlocks, 2, totalBlocks);
  if (!supportedBlocks) return null;
  const pulses = Array.isArray(input.pulses) && input.pulses.length === 2 && input.pulses.every((side) =>
    Array.isArray(side) && side.length === 3 && side.every((time) => bounded(time, -30, 7))
    && side[0] < side[1] && side[1] < side[2]) ? input.pulses : null;
  const blockLiftMs = Array.isArray(input.blockLiftMs) && input.blockLiftMs.length === totalBlocks
    && input.blockLiftMs.every((lift) => lift === null || bounded(lift, 0, 35))
    && input.blockLiftMs.filter((lift) => lift !== null).length === supportedBlocks ? input.blockLiftMs : null;
  const sideDifferenceDegrees = optionalNumber(input.sideDifferenceDegrees, 0, 360);
  return {
    status: input.status, supportedBlocks, totalBlocks, pulses, blockLiftMs,
    sideDifferenceMs: optionalNumber(input.sideDifferenceMs, 0, 5),
    ...(sideDifferenceDegrees !== null && { sideDifferenceDegrees }),
    unlockAboveNoiseDb: optionalNumber(input.unlockAboveNoiseDb, 0, 160),
    unlockProminenceDb: optionalNumber(input.unlockProminenceDb, 0, 160),
    liftSpreadMs: optionalNumber(input.liftSpreadMs, 0, 5)
  };
}

function parseMetadata(header) {
  if (!header || header.length > 4096) return null;
  let input;
  try { input = JSON.parse(decodeURIComponent(header)); }
  catch { return null; }
  const analysis = input?.analysis;
  const timestamp = typeof input?.recordedAt === "string" ? Date.parse(input.recordedAt) : NaN;
  if (!input || !RECORDING_DURATIONS.includes(input.durationSeconds)
    || !Number.isInteger(input.sampleRateHz) || !bounded(input.sampleRateHz, 15000, 192000)
    || !Number.isFinite(timestamp) || !positions.includes(input.position)
    || !bounded(input.liftAngleDegrees, 30, 75) || typeof input.liftAngleAssumed !== "boolean"
    || typeof analysis?.version !== "string" || !/^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][a-z0-9.-]+)?$/i.test(analysis.version)
    || analysis.version.length > 40 || !["measured", "failed"].includes(analysis.status)) return null;

  const { durationSeconds, sampleRateHz, position, liftAngleDegrees, liftAngleAssumed } = input;
  const frameCount = durationSeconds * sampleRateHz;
  const capture = input.capture;
  const measured = analysis.status === "measured";
  const readings = measured ? {
    detectedBph: optionalInteger(analysis.detectedBph, 12000, 48000),
    rateSecondsPerDay: optionalNumber(analysis.rateSecondsPerDay, -1000, 1000),
    beatErrorMs: optionalNumber(analysis.beatErrorMs, 0, 250),
    amplitudeDegrees: optionalNumber(analysis.amplitudeDegrees, 0, 380),
    quality: optionalText(analysis.quality, 40),
    coverage: optionalNumber(analysis.coverage, 0, 1),
    beats: optionalInteger(analysis.beats, 0, 450),
    liftMs: optionalNumber(analysis.liftMs, 0, 100),
    usedUnlock: optionalBoolean(analysis.usedUnlock),
    clipped: optionalBoolean(analysis.clipped)
  } : {};
  if (measured && (readings.detectedBph === null || readings.rateSecondsPerDay === null)) return null;
  const pulseEvidence = measured ? amplitudeEvidence(analysis.amplitudeEvidence) : null;

  return {
    schemaVersion: 1,
    recordedAt: new Date(timestamp).toISOString(),
    source: "microphone",
    durationSeconds, sampleRateHz, frameCount,
    wavBytes: WAV_HEADER_BYTES + frameCount * 4,
    movement: optionalText(input.movement, 48),
    watchName: optionalText(input.watchName, 70),
    position,
    requestedBph: optionalInteger(input.requestedBph, 12000, 48000),
    liftAngleDegrees, liftAngleAssumed,
    capture: {
      inputSampleRateHz: optionalInteger(capture?.inputSampleRateHz, 8000, 384000),
      channelCount: optionalInteger(capture?.channelCount, 1, 16),
      echoCancellation: optionalBoolean(capture?.echoCancellation),
      noiseSuppression: optionalBoolean(capture?.noiseSuppression),
      autoGainControl: optionalBoolean(capture?.autoGainControl)
    },
    analysis: {
      version: analysis.version,
      status: analysis.status,
      processingMs: optionalNumber(analysis.processingMs, 0, 90000),
      ...readings,
      ...(pulseEvidence && { amplitudeEvidence: pulseEvidence }),
      error: measured ? null : optionalText(analysis.error, 220)
    }
  };
}

async function readWav(request, metadata) {
  const length = request.headers.get("Content-Length");
  if ((length !== null && Number(length) !== metadata.wavBytes) || !request.body) return null;
  const expectedHeader = wavHeader(metadata.sampleRateHz, metadata.frameCount);
  const reader = request.body.getReader();
  const wav = new Uint8Array(metadata.wavBytes);
  let offset = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (offset + value.byteLength > wav.byteLength) {
      await reader.cancel();
      return null;
    }
    for (let index = 0; index < value.byteLength && offset + index < WAV_HEADER_BYTES; index++) {
      if (value[index] !== expectedHeader[offset + index]) {
        await reader.cancel();
        return null;
      }
    }
    wav.set(value, offset);
    offset += value.byteLength;
  }
  return offset === wav.byteLength ? wav : null;
}

export async function saveRecording(request, env) {
  if (request.method !== "POST") return error("Send a recording using POST.", 405, { Allow: "POST" });
  if (request.headers.get("Origin") !== new URL(request.url).origin) return error("Upload must come from Watchtime.", 403);
  if (request.headers.get("Content-Type") !== "audio/wav") return error("Expected a Watchtime WAV recording.", 415);
  const id = request.headers.get("X-Watchtime-Recording-Id");
  const metadata = parseMetadata(request.headers.get("X-Watchtime-Metadata"));
  if (!idPattern.test(id ?? "") || !metadata) return error("The recording details are invalid.", 400);

  const limiterKey = request.headers.get("CF-Connecting-IP") || "local";
  const { success } = await env.RECORDING_UPLOAD_LIMIT.limit({ key: limiterKey });
  if (!success) return error("Too many uploads. Try again in a minute.", 429, { "Retry-After": "60" });

  const wav = await readWav(request, metadata).catch(() => null);
  if (!wav) return error("The audio did not match the recording details.", 400);

  const objectKey = "recordings/" + id + ".wav";
  const metadataJson = JSON.stringify(metadata);
  try {
    const digest = await crypto.subtle.digest("SHA-256", wav);
    const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    // Keep the first upload immutable. An exact retry can repair a D1 write interrupted after R2 succeeds.
    const added = await env.RECORDINGS_AUDIO.put(objectKey, wav, {
      onlyIf: new Headers({ "If-None-Match": "*" }),
      httpMetadata: { contentType: "audio/wav" },
      customMetadata: { metadata: encodeURIComponent(metadataJson), sha256 },
      sha256: digest
    });
    const stored = added ?? await env.RECORDINGS_AUDIO.head(objectKey);
    if (!stored) return error("Storage is temporarily unavailable. Tap to retry.", 503);
    if (stored.customMetadata?.sha256 !== sha256 || stored.customMetadata?.metadata !== encodeURIComponent(metadataJson)) {
      return error("This recording ID is already in use.", 409);
    }
    await env.RECORDINGS_INDEX.prepare(
      "INSERT INTO recordings (id, object_key, received_at, audio_sha256, metadata_json) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING"
    ).bind(id, objectKey, stored.uploaded.toISOString(), sha256, metadataJson).run();
    return json({ id }, added ? 201 : 200);
  } catch {
    return error("Storage is temporarily unavailable. Tap to retry.", 503);
  }
}
