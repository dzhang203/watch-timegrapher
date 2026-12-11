import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { recordingWav, WAV_HEADER_BYTES } from "../public/recording-format.js";
import { ANALYZER_VERSION } from "../public/signal.js";
import { saveRecording } from "../src/recordings.js";

const url = "https://watchtime.dazhang.app/api/recordings";
const origin = new URL(url).origin;
const sampleRateHz = 48000;
const durationSeconds = 15;

function request(id, analysis, { body, requestOrigin = origin } = {}) {
  const metadata = {
    recordedAt: "2026-12-10T08:00:00.000Z",
    sampleRateHz, durationSeconds, movement: "Longines L888", watchName: "Master Collection",
    position: "Dial up", requestedBph: 25200, liftAngleDegrees: 51, liftAngleAssumed: true,
    capture: { noiseSuppression: false },
    analysis: { version: ANALYZER_VERSION, ...analysis }
  };
  return new Request(url, {
    method: "POST",
    headers: {
      Origin: requestOrigin, "Content-Type": "audio/wav",
      "X-Watchtime-Recording-Id": id,
      "X-Watchtime-Metadata": encodeURIComponent(JSON.stringify(metadata))
    },
    body: body ?? recordingWav(new Float32Array(sampleRateHz * durationSeconds), sampleRateHz)
  });
}

function storage() {
  const objects = new Map();
  const rows = new Map();
  let failNextWrite = false;
  return {
    objects, rows,
    failIndexOnce() { failNextWrite = true; },
    env: {
      RECORDING_UPLOAD_LIMIT: { async limit() { return { success: true }; } },
      RECORDINGS_AUDIO: {
        async put(key, body, options) {
          assert.equal(options.onlyIf.get("If-None-Match"), "*");
          if (objects.has(key)) return null;
          const entry = { uploaded: new Date(), customMetadata: options.customMetadata, body };
          objects.set(key, entry);
          return entry;
        },
        async head(key) { return objects.get(key); }
      },
      RECORDINGS_INDEX: {
        prepare(sql) {
          assert.match(sql, /ON CONFLICT \(id\) DO NOTHING/);
          return {
            bind(id, key, timestamp, sha256, metadataJson) {
              return {
                async run() {
                  if (failNextWrite) {
                    failNextWrite = false;
                    throw new Error("Interrupted D1 write");
                  }
                  if (!rows.has(id)) rows.set(id, { key, timestamp, sha256, metadata: JSON.parse(metadataJson) });
                }
              };
            }
          };
        }
      }
    }
  };
}

test("the upload preserves microphone samples when the analyzer transfers their buffer", async () => {
  const samples = Float32Array.of(0.25, -0.125, 0.00001);
  const wav = recordingWav(samples, sampleRateHz);
  structuredClone(samples, { transfer: [samples.buffer] });
  const bytes = new DataView(await wav.arrayBuffer());
  assert.equal(bytes.getUint16(20, true), 3);
  assert.equal(bytes.getUint32(24, true), sampleRateHz);
  assert.equal(bytes.getUint32(46, true), 3);
  assert.equal(bytes.getFloat32(WAV_HEADER_BYTES, true), 0.25);
  assert.equal(bytes.getFloat32(WAV_HEADER_BYTES + 4, true), -0.125);
  assert.equal(bytes.getFloat32(WAV_HEADER_BYTES + 8, true), Math.fround(0.00001));
});

test("the audio worklet sends its PCM buffer only once", () => {
  const chunks = [];
  let Capture;
  runInNewContext(readFileSync(new URL("../public/capture.js", import.meta.url), "utf8"), {
    sampleRate: 48000,
    AudioWorkletProcessor: class {
      port = { postMessage: (message, transfer) => chunks.push(structuredClone(message, { transfer })) };
    },
    registerProcessor(_name, implementation) { Capture = implementation; }
  });
  const capture = new Capture({ processorOptions: { frames: 2 } });
  const input = [[new Float32Array(Math.round(48000 * 0.35) + 2)]];
  assert.equal(capture.process(input), false);
  assert.equal(capture.process(input), false);
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].samples.length, 2);
});

test("indexes analyzer version, amplitude values and missing results", async () => {
  const { env, rows, objects } = storage();
  const cases = [
    { status: "measured", detectedBph: 25200, rateSecondsPerDay: 4, beatErrorMs: 0.3, amplitudeDegrees: 276,
      amplitudeEvidence: { status: "usable", totalBlocks: 5, supportedBlocks: 3,
        pulses: [[-8.2, -5, 0], [-8.1, -4.9, 0]], blockLiftMs: [8.1, null, 8.2, null, 8.3],
        sideDifferenceMs: 0.1, sideDifferenceDegrees: 3.1, unlockAboveNoiseDb: 6, unlockProminenceDb: 4, liftSpreadMs: 0.2 } },
    { version: "2.0.0", status: "measured", detectedBph: 25200, rateSecondsPerDay: 4, beatErrorMs: null, amplitudeDegrees: null,
      amplitudeEvidence: { status: "unresolved", totalBlocks: 5, reason: "insufficient triplet agreement" } },
    { status: "failed", error: "No stable beat detected" }
  ];
  for (const analysis of cases) {
    const id = crypto.randomUUID();
    const response = await saveRecording(request(id, analysis), env);
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), { id });
    const row = rows.get(id);
    assert.ok(objects.has(row.key));
    assert.equal(row.metadata.analysis.version, analysis.version ?? ANALYZER_VERSION);
    assert.equal(row.metadata.analysis.amplitudeDegrees ?? null, analysis.amplitudeDegrees ?? null);
    assert.equal(row.metadata.analysis.error, analysis.error ?? null);
    assert.deepEqual(row.metadata.analysis.amplitudeEvidence, analysis.amplitudeEvidence);
    assert.equal(row.metadata.capture.noiseSuppression, false);
    assert.equal(row.metadata.liftAngleAssumed, true);
  }
});

test("a retry repairs an interrupted index write without replacing the recording", async () => {
  const { env, objects, rows, failIndexOnce } = storage();
  const id = crypto.randomUUID();
  const analysis = { status: "failed", error: "No stable beat detected" };
  failIndexOnce();
  assert.equal((await saveRecording(request(id, analysis), env)).status, 503);
  assert.equal(objects.size, 1);
  assert.equal(rows.size, 0);
  assert.equal((await saveRecording(request(id, analysis), env)).status, 200);
  assert.equal((await saveRecording(request(id, { ...analysis, error: "Changed" }), env)).status, 409);
  assert.equal(objects.size, 1);
  assert.equal(rows.size, 1);
});

test("cross-origin requests and incorrect WAV payloads cannot write to storage", async () => {
  const { env, objects, rows } = storage();
  const id = crypto.randomUUID();
  const analysis = { status: "failed" };
  assert.equal((await saveRecording(request(id, analysis, { requestOrigin: "https://example.com" }), env)).status, 403);
  const wrongHeader = recordingWav(new Float32Array(durationSeconds * sampleRateHz), 44100);
  assert.equal((await saveRecording(request(id, analysis, { body: wrongHeader }), env)).status, 400);
  assert.equal((await saveRecording(request(id, analysis, { body: new Uint8Array(4096) }), env)).status, 400);
  assert.equal((await saveRecording(new Request(url), env)).status, 405);
  assert.equal(objects.size, 0);
  assert.equal(rows.size, 0);
});
