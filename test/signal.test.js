import { test } from "node:test";
import assert from "node:assert/strict";
import { analyze } from "../public/signal.js";

function recording({
  bph = 28800, lift = 50, rate = 7, beatError = 0.55, amplitude = 275,
  sampleRate = 48000, seconds = 12, noise = 0, onlyDrop = false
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
    const strength = beat % 2 ? 0.78 : 1;
    if (!onlyDrop) {
      addClick(time, strength * 0.024, 4050);
      addClick(time + liftTime * 0.53, strength * 0.036, 4050);
    }
    addClick(time + liftTime, strength * 0.10, 4050);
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

test("rejects silence, clipping and noise without a watch", () => {
  assert.throws(() => analyze(new Float32Array(48000 * 12), 48000), /silent/);
  assert.throws(() => analyze(new Float32Array(48000 * 12).fill(1), 48000), /clipped/);
  const noisyRoom = recording({ bph: 0, noise: 0.044 });
  assert.throws(() => analyze(noisyRoom, 48000), /No stable beat/);
});
