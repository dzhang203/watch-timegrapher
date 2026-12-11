import { test } from "node:test";
import assert from "node:assert/strict";
import { analyze } from "../public/signal.js";

function recording({
  bph = 28800, lift = 50, rate = 7, beatError = 0.55, amplitude = 275,
  sampleRate = 48000, seconds = 12, noise = 0, onlyDrop = false,
  missingUnlockBlocks = [], omitImpulse = false, tockUnlockOffset = 0, extraClickBlocks = [],
  recurringClick = false, amplitudeDrift = 0, watchGain = 1
} = {}) {
  const pcm = new Float32Array(sampleRate * seconds);
  let randomState = 729;
  function random() {
    randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
    return randomState / 4294967296 - 0.5;
  }
  function addClick(time, level, frequency) {
    const start = Math.round(time * sampleRate);
    for (let offset = 0; offset < sampleRate * 0.0025; offset++) {
      const t = offset / sampleRate;
      if (start + offset >= pcm.length) break;
      pcm[start + offset] += level * Math.sin(2 * Math.PI * frequency * t) * Math.exp(-t / 0.00024);
    }
  }
  for (let index = 0; index < pcm.length; index++) {
    const t = index / sampleRate;
    const room = (0.24 + 0.76 * Math.sin(6.4 * t) ** 2) * (0.5 * Math.sin(2 * Math.PI * 213 * t)
      + 0.22 * Math.sin(2 * Math.PI * 619 * t) + 0.18 * Math.sin(2 * Math.PI * 1830 * t));
    pcm[index] = noise * (room + random() * 0.15);
  }
  const period = 3600 / (bph * (1 + rate / 86400));
  const liftTime = 2 * period * Math.asin(lift / (2 * amplitude)) / Math.PI;
  for (let beat = 0; beat * period + 0.06 < seconds; beat++) {
    if (noise && beat % 29 === 12) continue;
    const time = 0.06 + beat * period + (beat % 2) * beatError / 1000 + random() * 0.00008;
    const strength = watchGain * (beat % 2 ? 0.78 : 1);
    const block = Math.floor(time / 3);
    const drop = time + liftTime;
    const localAmplitude = amplitude + amplitudeDrift * (time / seconds - 0.5);
    const localLift = 2 * period * Math.asin(lift / (2 * localAmplitude)) / Math.PI;
    const unlock = drop - localLift;
    if (!onlyDrop) {
      if (!missingUnlockBlocks.includes(block)) addClick(unlock + (beat % 2) * tockUnlockOffset, strength * 0.024, 4050);
      if (!omitImpulse) addClick(unlock + localLift * (recurringClick ? 0.30 : 0.53), strength * 0.036, 4050);
    }
    if (extraClickBlocks.includes(block)) addClick(unlock - 0.0023, strength * 0.032, 7050);
    if (recurringClick) addClick(unlock - 0.0016, strength * 0.012, 7300);
    addClick(drop, strength * 0.10, 4050);
  }
  if (noise) for (const time of [0.83, 1.6, 2.904, 3.5, 4.11, 7.39, 8.25, 9.65, 10.72, 11.37]) addClick(time, 0.14, 6200);
  return pcm;
}

test("measures the four presets' beat rates, beat error and amplitude in uneven room noise", () => {
  for (const [bph, liftAngle] of [[25200, 51], [28800, 50], [28800, 53], [28800, 51]]) {
    const result = analyze(recording({ bph, lift: liftAngle, noise: 0.044 }), 48000, { liftAngle });
    assert.equal(result.bph, bph);
    assert.ok(Math.abs(result.rate - 7) < 2, String(result.rate));
    assert.ok(Math.abs(result.beatError - 0.55) < 0.18, String(result.beatError));
    assert.ok(Math.abs(result.amplitude - 275) < 15, String(result.amplitude));
    assert.ok(result.usedUnlock);
  }
});

test("handles 30 seconds at 44.1 kHz and rejects the half-rate alias", () => {
  const samples = recording({ sampleRate: 44100, seconds: 30, rate: -14, noise: 0.040 });
  const reading = analyze(samples, 44100, { liftAngle: 50 });
  assert.equal(reading.bph, 28800);
  assert.ok(Math.abs(reading.rate + 14) < 1.5, String(reading.rate));
  assert.ok(reading.coverage > 0.9);
});

test("marks a drop-only result as approximate and leaves amplitude unavailable", () => {
  const reading = analyze(recording({ onlyDrop: true }), 48000, { liftAngle: 50 });
  assert.ok(Math.abs(reading.beatError - 0.55) < 0.15, String(reading.beatError));
  assert.equal(reading.amplitude, null);
  assert.equal(reading.usedUnlock, false);
});

test("aggregates 15 seconds from the blocks with corroborated tick and tock triplets", () => {
  const reading = analyze(recording({ seconds: 15, noise: 0.025, missingUnlockBlocks: [1, 3], extraClickBlocks: [2] }),
    48000, { bph: 28800, liftAngle: 50 });
  assert.ok(Math.abs(reading.amplitude - 275) < 10, String(reading.amplitude));
  assert.equal(reading.amplitudeEvidence.supportedBlocks, 3);
  assert.equal(reading.amplitudeEvidence.totalBlocks, 5);
  assert.equal(reading.amplitudeEvidence.blockLiftMs[1], null);
  assert.equal(reading.amplitudeEvidence.blockLiftMs[3], null);
  assert.ok(reading.amplitudeEvidence.sideDifferenceMs < 0.3);
});

test("withholds amplitude when there is no trio, a minority of usable blocks, or persistent tick–tock disagreement", () => {
  for (const options of [{ omitImpulse: true }, { missingUnlockBlocks: [0, 2, 4] }, { tockUnlockOffset: -0.0022 }]) {
    const reading = analyze(recording({ seconds: 15, ...options }), 48000, { bph: 28800, liftAngle: 50 });
    assert.equal(reading.amplitude, null, JSON.stringify(options));
    assert.equal(reading.amplitudeEvidence.status, "unresolved");
    assert.ok(Math.abs(reading.rate - 7) < 2);
  }
});

test("withholds amplitude when a recurring click makes two well-supported unlocks plausible", () => {
  const reading = analyze(recording({ seconds: 15, recurringClick: true }), 48000, { bph: 28800, liftAngle: 50 });
  assert.equal(reading.amplitude, null);
  assert.equal(reading.amplitudeEvidence.reason, "competing triplets");
  assert.ok(Math.abs(reading.rate - 7) < 2);
});

test("still measures a quiet watch with modest amplitude drift", () => {
  const samples = recording({ seconds: 15, noise: 0.005, amplitudeDrift: 12, watchGain: 0.17 });
  const reading = analyze(samples, 48000, { bph: 28800, liftAngle: 50 });
  assert.ok(reading.amplitude !== null && Math.abs(reading.amplitude - 275) < 5, String(reading.amplitude));
  assert.ok(reading.amplitudeEvidence.supportedBlocks >= 4);
  assert.ok(reading.amplitudeEvidence.sideDifferenceDegrees < 10);
});

test("rejects silence, clipping and noise without a watch", () => {
  assert.throws(() => analyze(new Float32Array(48000 * 12), 48000), /silent/);
  assert.throws(() => analyze(new Float32Array(48000 * 12).fill(1), 48000), /clipped/);
  const noisyRoom = recording({ bph: 0, noise: 0.044 });
  assert.throws(() => analyze(noisyRoom, 48000), /No stable beat/);
});
