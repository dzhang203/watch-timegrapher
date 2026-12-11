import { biquad } from "./filters.js";

const BANDS = [[850, 2200], [2200, 4000], [4000, 7000], [7000, 10500], [10500, 16000]];
const BLOCK_SECONDS = 3;
const AMPLITUDE_DISAGREEMENT = 10;
const median = (values) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((first, second) => first - second);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

function envelope(samples, offset, length, stride, sampleRate, band) {
  const highPass = biquad(sampleRate, band[0], true);
  const lowPass = biquad(sampleRate, band[1], false);
  const energy = new Float32Array(length);
  for (let index = 0; index < length; index++) {
    let power = 0;
    for (let sample = 0; sample < stride; sample++) {
      const value = lowPass(highPass(samples[offset++]));
      power += value * value;
    }
    energy[index] = power / stride;
  }
  const smooth = new Float32Array(length);
  for (let index = 2; index + 2 < length; index++) {
    smooth[index] = Math.sqrt((energy[index - 2] + 4 * energy[index - 1] + 6 * energy[index]
      + 4 * energy[index + 1] + energy[index + 2]) / 16);
  }
  return smooth;
}

function stack(beats, bands, length, first = 0, last = length) {
  const scratch = new Array(beats.length);
  return Array.from({ length: bands }, (_, band) => Float32Array.from({ length: last - first }, (_, index) => {
    for (let row = 0; row < beats.length; row++) {
      const beat = beats[row];
      scratch[row] = beat.bands[band][index + first + beat.shift] ?? 0;
    }
    scratch.sort((one, two) => one - two);
    const middle = Math.floor(scratch.length / 2);
    return scratch.length % 2 ? scratch[middle] : (scratch[middle - 1] + scratch[middle]) / 2;
  }));
}

function alignToDrop(beats, count, length, anchor, stepMs) {
  const start = anchor - Math.round(1.5 / stepMs);
  const end = anchor + Math.round(2.5 / stepMs);
  const radius = Math.round(1.35 / stepMs);
  const template = stack(beats, count, length, start, end);
  const weights = Array.from({ length: count }, (_, band) => Math.max(0.08,
    Math.min(4, Math.log2(median(beats.map(({ snr }) => snr[band]))) - 1)));
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const norms = template.map((band) => band.reduce((sum, value) => sum + value * value, 0));

  for (const beat of beats) {
    let best = -Infinity;
    for (let shift = -radius; shift <= radius; shift++) {
      let score = 0;
      for (let band = 0; band < count; band++) {
        let dot = 0;
        let power = 0;
        for (let index = start; index < end; index++) {
          const value = beat.bands[band][index + shift];
          dot += value * template[band][index - start];
          power += value * value;
        }
        score += weights[band] * dot / (Math.sqrt(norms[band] * power) + 1e-10);
      }
      score -= 0.03 * stepMs * Math.abs(shift) * totalWeight;
      if (score > best) {
        best = score;
        beat.shift = shift;
      }
    }
  }
}

function extractBeats(samples, sampleRate, events) {
  const stride = Math.max(1, Math.round(sampleRate / 12000));
  const stepMs = 1000 * stride / sampleRate;
  const anchor = Math.round(36 / stepMs);
  const length = anchor + Math.round(11 / stepMs);
  const bands = BANDS.map(([low, high]) => [low, Math.min(high, 0.46 * sampleRate)])
    .filter(([low, high]) => high > 1.20 * low);
  const before = Math.round(24 / stepMs);
  const preBeat = Math.round(6 / stepMs);
  const nearDrop = Math.round(2.35 / stepMs);
  const bySide = [[], []];
  for (const { time, parity } of events) {
    const offset = Math.round(time * sampleRate) - anchor * stride;
    if (offset < 0 || offset + length * stride > samples.length) continue;
    const levels = bands.map((band) => envelope(samples, offset, length, stride, sampleRate, band));
    const peaks = levels.map((band) => Math.max(...band.subarray(anchor - nearDrop, anchor + nearDrop + 1)));
    const snr = levels.map((band, index) => peaks[index]
      / Math.max(1e-8, median(band.subarray(anchor - before, anchor - before + preBeat))));
    bySide[parity].push({ time, bands: levels, peaks, snr, shift: 0 });
  }
  for (const beats of bySide) {
    if (!beats.length) continue;
    const typicalPeak = bands.map((_, band) => median(beats.map(({ peaks }) => peaks[band])));
    for (const { bands: levels, peaks } of beats) {
      for (let band = 0; band < levels.length; band++) {
        const normalizer = Math.max(1e-8, peaks[band], typicalPeak[band] * 0.50);
        for (let index = 0; index < length; index++) levels[band][index] /= normalizer;
      }
    }
    alignToDrop(beats, bands.length, length, anchor, stepMs);
  }
  return { bySide, anchor, length, stepMs, bands: bands.length };
}

function localPeaks(values, band, geometry, minimumLevel, minimumProminence) {
  const { anchor, stepMs } = geometry;
  const start = anchor - Math.round(22 / stepMs);
  const end = anchor + Math.round(4.3 / stepMs);
  const baselineStart = anchor - Math.round(28 / stepMs);
  const baselineEnd = anchor - Math.round(23 / stepMs);
  const floor = median(values.subarray(baselineStart, baselineEnd));
  const peaks = [];
  const search = Math.round(1.6 / stepMs);
  for (let index = start; index < end; index++) {
    const peak = values[index];
    if (peak <= values[index - 1] || peak < values[index + 1]) continue;
    const level = 20 * Math.log10((peak + 1e-7) / (floor + 1e-7));
    if (level < minimumLevel) continue;
    let left = peak;
    let right = peak;
    for (let i = index - 1; i >= index - search && values[i] <= peak; i--) left = Math.min(left, values[i]);
    for (let i = index + 1; i <= index + search && values[i] <= peak; i++) right = Math.min(right, values[i]);
    const prominence = 20 * Math.log10((peak + 1e-7) / (Math.max(left, right) + 1e-7));
    if (prominence < minimumProminence) continue;

    const first = index - Math.round(1.25 / stepMs);
    let base = peak;
    for (let i = first; i < index; i++) base = Math.min(base, values[i]);
    const half = (base + peak) / 2;
    let edge = index;
    while (edge > first && values[edge - 1] > half) edge--;
    const rise = values[edge] - values[edge - 1];
    const crossing = edge - (rise > 1e-10 ? Math.min(1, Math.max(0, (values[edge] - half) / rise)) : 0);
    peaks.push({ time: (crossing - anchor) * stepMs, level, prominence, band,
      rise: peak - Math.max(left, right), peakIndex: index });
  }
  return peaks.filter((peak) => !peaks.some((other) => other.level > peak.level
    && Math.abs(other.peakIndex - peak.peakIndex) * stepMs < 0.72));
}

function profilePeaks(beats, geometry, minimumLevel, minimumProminence) {
  if (beats.length < 4) return [];
  return stack(beats, geometry.bands, geometry.length).flatMap((profile, band) =>
    localPeaks(profile, band, geometry, minimumLevel, minimumProminence));
}

function groupPeaks(peaks) {
  const groups = [];
  for (const peak of [...peaks].sort((a, b) => a.time - b.time)) {
    if (!groups.length || peak.time - groups.at(-1)[0].time > 0.44) groups.push([]);
    groups.at(-1).push(peak);
  }
  return groups.map((members) => {
    let offset = 0;
    let weightSum = 0;
    for (const peak of members) {
      const weight = Math.min(10, peak.prominence) + 0.2 * Math.min(22, peak.level);
      offset += peak.time * weight;
      weightSum += weight;
    }
    return {
      time: offset / weightSum,
      bands: new Set(members.map((p) => p.band)).size,
      prominence: Math.max(...members.map((p) => p.prominence)),
      rise: Math.max(...members.map((p) => p.rise)),
      level: Math.max(...members.map((p) => p.level))
    };
  });
}

function strength(pulse) {
  return Math.min(10, pulse.prominence) + 0.16 * Math.min(24, pulse.level) + 0.60 * (pulse.bands - 1);
}

function nearestEvent(events, time, radius) {
  let best;
  let score = -Infinity;
  for (const pulse of events) {
    const distance = Math.abs(pulse.time - time);
    if (distance > radius) continue;
    const candidate = strength(pulse) - 3.2 * distance;
    if (candidate > score) {
      best = pulse;
      score = candidate;
    }
  }
  return best;
}

function seedTriplets(peaks, blockPeaks, bounds) {
  const recurring = peaks.filter((pulse) => blockPeaks.filter((events) =>
    events.some((event) => Math.abs(event.time - pulse.time) <= 0.62)).length >= Math.max(2, Math.ceil(blockPeaks.length * 0.4)));
  const dropCandidates = recurring.filter((pulse) => pulse.time >= -1.55 && pulse.time <= 1.05);
  dropCandidates.sort((left, right) =>
    (Math.min(30, right.level) + right.prominence - 6 * Math.abs(right.time))
    - (Math.min(30, left.level) + left.prominence - 6 * Math.abs(left.time)));
  const drop = dropCandidates[0];
  if (!drop) return [];
  const seeds = [];
  for (const unlock of recurring) {
    const lift = drop.time - unlock.time;
    if (lift < bounds[0] || lift > bounds[1]) continue;
    const middle = recurring.filter((pulse) => pulse.rise >= 0.024 && pulse.time - unlock.time >= Math.max(0.95, 0.12 * lift)
      && pulse.time - unlock.time <= 0.61 * lift && drop.time - pulse.time >= Math.max(1.35, 0.15 * lift));
    middle.sort((a, b) => strength(b) - strength(a));
    for (const impulse of middle.slice(0, 2)) seeds.push({ unlock, impulse, drop, lift });
  }
  return seeds;
}

function blockTriplet(events, seed) {
  const unlock = nearestEvent(events, seed.unlock.time, 0.70);
  const impulse = nearestEvent(events, seed.impulse.time, 0.82);
  const drop = nearestEvent(events, seed.drop.time, 0.72);
  if (!unlock || !impulse || !drop || impulse.rise < 0.020
    || impulse.time - unlock.time < 0.78 || drop.time - impulse.time < 1.27) return null;
  return { unlock, impulse, drop, lift: drop.time - unlock.time };
}

function aggregate(tick, tock, blocks, minimum, amplitudeAt) {
  const votes = [];
  for (const [index, block] of blocks.entries()) {
    const left = blockTriplet(block[0], tick);
    const right = blockTriplet(block[1], tock);
    if (!left || !right) continue;
    const lift = (left.lift + right.lift) / 2;
    const sideGap = Math.abs(left.lift - right.lift);
    if (sideGap > Math.min(0.94, Math.max(0.39, 0.105 * lift))) continue;
    const pulses = [left, right].map(({ unlock, impulse, drop }) => [unlock.time, impulse.time, drop.time]);
    const sideDifferenceDegrees = Math.abs(amplitudeAt(left.lift) - amplitudeAt(right.lift));
    votes.push({ index, lift, sideGap, sideDifferenceDegrees, pulses, weakUnlock: Math.min(left.unlock.level, right.unlock.level),
      prominence: Math.min(left.unlock.prominence, right.unlock.prominence) });
  }
  if (votes.length < minimum) return null;
  const center = median(votes.map(({ lift }) => lift));
  const mad = median(votes.map(({ lift }) => Math.abs(lift - center)));
  const tolerance = Math.max(0.32, Math.min(0.72, 3.5 * mad));
  const accepted = votes.filter(({ lift }) => Math.abs(lift - center) <= tolerance);
  if (accepted.length < minimum) return null;
  const lifts = accepted.map(({ lift }) => lift);
  const blockLiftMs = Array.from({ length: blocks.length }, () => null);
  for (const vote of accepted) blockLiftMs[vote.index] = Number(vote.lift.toFixed(3));
  const pulses = [0, 1].map((side) => [0, 1, 2].map((event) =>
    Number(median(accepted.map((vote) => vote.pulses[side][event])).toFixed(3))));
  return {
    tick, tock, lift: median(lifts), pulses, blockLiftMs, supportedBlocks: accepted.length, totalBlocks: blocks.length,
    sideDifferenceMs: median(accepted.map(({ sideGap }) => sideGap)),
    sideDifferenceDegrees: median(accepted.map((vote) => vote.sideDifferenceDegrees)),
    unlockAboveNoiseDb: median(accepted.map(({ weakUnlock }) => weakUnlock)),
    unlockProminenceDb: median(accepted.map(({ prominence }) => prominence)),
    liftSpreadMs: Math.max(...lifts) - Math.min(...lifts)
  };
}

function clearlyWeakerPrecursor(primary, other) {
  const strengthGap = other.unlockAboveNoiseDb - primary.unlockAboveNoiseDb;
  if (primary.unlockAboveNoiseDb >= 9 || strengthGap < 18
    || other.supportedBlocks < primary.supportedBlocks - 1
    || primary.lift - other.lift < Math.max(1.25, 0.11 * primary.lift)) return false;
  // A faint precursor can recur with the beat. Retain a faint unlock immediately followed
  // by a strong impulse, which is itself the most common rival unlock interpretation.
  const relabelsCloseImpulse = ["tick", "tock"].every((side) =>
    Math.abs(primary[side].impulse.time - other[side].unlock.time) < 0.82
    && primary[side].impulse.time - primary[side].unlock.time <= 0.36 * primary[side].lift);
  return !relabelsCloseImpulse || strengthGap >= 26;
}

function conflicts(primary, other) {
  if (primary.lift - other.lift <= Math.max(0.82, 0.095 * primary.lift)) return false;
  const relabelsImpulse = ["tick", "tock"].every((side) =>
    Math.abs(primary[side].impulse.time - other[side].unlock.time) < 0.83);
  if (relabelsImpulse) return false;
  return other.supportedBlocks >= primary.supportedBlocks + 1
    || (other.supportedBlocks === primary.supportedBlocks && other.unlockProminenceDb > primary.unlockProminenceDb + 3.5
      && other.sideDifferenceMs + 0.23 < primary.sideDifferenceMs);
}

function corroboratesDifferentUnlock(primary, other, amplitudeAt) {
  if (amplitudeAt(other.lift) - amplitudeAt(primary.lift) < AMPLITUDE_DISAGREEMENT
    || other.supportedBlocks < primary.supportedBlocks - 1) return false;
  // The later interpretation needs its own clear impulse on both sides. A shoulder
  // after the stronger click can otherwise turn a genuine faint unlock into an ambiguity.
  return ["tick", "tock"].every((side) => {
    const previous = primary[side];
    const { unlock, impulse } = other[side];
    return unlock.time - previous.unlock.time >= 0.44
      && impulse.rise >= Math.max(0.10, 0.5 * previous.impulse.rise)
      && impulse.prominence >= 5 && impulse.bands >= 2;
  });
}

export function measureAmplitude(samples, sampleRate, track, angle) {
  const geometry = extractBeats(samples, sampleRate, track.events);
  const duration = samples.length / sampleRate;
  const count = Math.max(2, Math.round(duration / BLOCK_SECONDS));
  const minimum = Math.max(2, Math.ceil(count * 0.6));
  const full = geometry.bySide.map((beats) => groupPeaks(profilePeaks(beats, geometry, 3.55, 1.5)));
  const blocks = Array.from({ length: count }, (_, block) => geometry.bySide.map((beats) =>
    groupPeaks(profilePeaks(beats.filter(({ time }) => Math.floor(time / duration * count) === block), geometry, 3.05, 1.3))));
  const bounds = [370, 105].map((amplitude) => 2000 * track.period * Math.asin(angle / (2 * amplitude)) / Math.PI);
  const amplitudeAt = (lift) => angle / (2 * Math.sin(Math.PI * lift / (2000 * track.period)));
  const [ticks, tocks] = full.map((events, side) => seedTriplets(events, blocks.map((block) => block[side]), bounds));
  const candidates = [];
  for (const tick of ticks) {
    for (const tock of tocks) {
      if (Math.abs(tick.lift - tock.lift) > 0.95
        || Math.abs((tick.impulse.time - tick.unlock.time) - (tock.impulse.time - tock.unlock.time)) > 1.35) continue;
      const candidate = aggregate(tick, tock, blocks, minimum, amplitudeAt);
      if (candidate) candidates.push(candidate);
    }
  }
  // Prefer the earliest corroborated sound. A loud impulse must not displace it as the unlock.
  candidates.sort((a, b) => b.lift - a.lift);
  const plausible = candidates.filter((candidate) => !candidates.some((other) => clearlyWeakerPrecursor(candidate, other)));
  const best = plausible[0];
  if (!best || plausible.slice(1).some((candidate) =>
    corroboratesDifferentUnlock(best, candidate, amplitudeAt) || conflicts(best, candidate))) {
    return { evidence: { status: "unresolved", totalBlocks: count,
      reason: best ? "competing triplets" : "insufficient triplet agreement" } };
  }
  const { lift, tick, tock, ...evidence } = best;
  const amplitude = amplitudeAt(lift);
  if (amplitude < 105 || amplitude > 370) return { evidence: { status: "unresolved", totalBlocks: count, reason: "lift outside detectable range" } };
  const strong = evidence.supportedBlocks >= Math.ceil(count * 0.8)
    && evidence.sideDifferenceMs <= Math.max(0.26, 0.048 * lift)
    && evidence.sideDifferenceDegrees <= AMPLITUDE_DISAGREEMENT
    && evidence.unlockAboveNoiseDb >= 6 && evidence.unlockProminenceDb >= 3 && evidence.liftSpreadMs <= 0.62;
  return { amplitude, liftMs: lift, evidence: { ...evidence, status: strong ? "strong" : "usable" } };
}
