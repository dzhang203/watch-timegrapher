// Keep the tempo search coarse; preserve a high-resolution envelope for pulse timing.
export const ANALYZER_VERSION = "1.0.0";
export const BEAT_RATES = [14400, 16200, 17280, 18000, 19800, 20160, 21600, 23400, 25200, 28800, 32400, 36000];

const median = (values) => quantile(values, 0.5);
function quantile(values, fraction) {
  const sorted = [...values].sort((first, second) => first - second);
  const index = (sorted.length - 1) * fraction;
  return sorted[Math.floor(index)] + (sorted[Math.ceil(index)] - sorted[Math.floor(index)]) * (index % 1);
}

function biquad(sampleRate, frequency, highpass) {
  const angle = 2 * Math.PI * frequency / sampleRate;
  const cosine = Math.cos(angle);
  const alpha = Math.sin(angle) / Math.SQRT2;
  const gain = (1 + (highpass ? cosine : -cosine)) / (2 * (1 + alpha));
  const middle = (highpass ? -2 : 2) * gain;
  const a1 = -2 * cosine / (1 + alpha);
  const a2 = (1 - alpha) / (1 + alpha);
  let first = 0;
  let second = 0;
  return (input) => {
    const output = first + gain * input;
    first = second + middle * input - a1 * output;
    second = gain * input - a2 * output;
    return output;
  };
}

function extractEnvelope(samples, sampleRate, band) {
  const stride = Math.max(1, Math.round(sampleRate / 10000));
  const frequency = sampleRate / stride;
  const highpass = biquad(sampleRate, band[0], true);
  const lowpass = biquad(sampleRate, Math.min(band[1], sampleRate * 0.43), false);
  const envelope = new Float32Array(Math.floor(samples.length / stride));
  let clipped = 0;
  let rawPeak = 0;
  for (let index = 0, sample = 0; index < envelope.length; index++) {
    let power = 0;
    for (let offset = 0; offset < stride; offset++, sample++) {
      const input = samples[sample];
      const magnitude = Math.abs(input);
      clipped += magnitude >= 0.99;
      rawPeak = Math.max(rawPeak, magnitude);
      const filtered = lowpass(highpass(input));
      power += filtered * filtered;
    }
    envelope[index] = Math.sqrt(power / stride);
  }
  const smooth = new Float32Array(envelope.length);
  for (let index = 2; index < envelope.length - 2; index++) {
    smooth[index] = (envelope[index - 2] + 2 * envelope[index - 1] + 3 * envelope[index]
      + 2 * envelope[index + 1] + envelope[index + 2]) / 9;
  }
  return { envelope: smooth, frequency, rawPeak, clipped: clipped / samples.length };
}

function normalizeBackground(envelope, frequency) {
  const window = Math.round(frequency * 0.5);
  const floors = [];
  for (let start = 0; start < envelope.length; start += window) {
    const levels = [];
    for (let index = start; index < Math.min(start + window, envelope.length); index += 8) levels.push(envelope[index]);
    floors.push(quantile(levels, 0.66));
  }
  const reference = Math.max(1e-8, median(floors));
  for (let index = 0; index < envelope.length; index++) {
    const phase = Math.min(floors.length - 1, Math.max(0, index / window - 0.5));
    const floor = floors[Math.floor(phase)] * (1 - phase % 1) + floors[Math.ceil(phase)] * (phase % 1);
    envelope[index] *= Math.min(3, reference / Math.max(reference / 3, floor));
  }
}

function strongest(values, from, to) {
  const start = Math.max(1, Math.floor(from));
  const end = Math.min(values.length - 2, Math.ceil(to));
  let winner = start;
  for (let index = start + 1; index <= end; index++) {
    if (values[index] > values[winner]) winner = index;
  }
  return winner;
}

function finePeak(values, index) {
  const before = values[index - 1];
  const middle = values[index];
  const after = values[index + 1];
  const curvature = 2 * (before - 2 * middle + after);
  if (curvature >= 0) return index;
  return index + Math.max(-0.5, Math.min(0.5, (before - after) / curvature));
}

function tempoSignal(envelope, frequency) {
  const hop = Math.round(frequency / 1000);
  const bins = new Float32Array(Math.floor(envelope.length / hop));
  for (let index = 0; index < bins.length; index++) {
    for (let offset = 0; offset < hop; offset++) {
      bins[index] = Math.max(bins[index], envelope[index * hop + offset]);
    }
  }
  const background = quantile(bins, 0.72);
  const upper = quantile(bins, 0.97);
  const signal = bins.map((bin) => Math.min(1, Math.max(0, bin - 1.4 * background) / Math.max(upper, 1e-9)));
  return { signal, frequency: frequency / hop, background };
}

function tempoCandidates(signal, frequency, rates) {
  const energy = signal.reduce((sum, value) => sum + value ** 2, 0);
  if (!energy) return [];
  const candidates = [];
  for (const bph of rates) {
    const nominal = 3600 * frequency / bph;
    let best = { correlation: 0 };
    for (let lag = Math.round(2 * nominal * 0.991); lag <= Math.round(2 * nominal * 1.009); lag++) {
      let once = 0;
      let twice = 0;
      for (let index = 2 * lag; index < signal.length; index++) {
        const sample = signal[index];
        once += sample * signal[index - lag];
        twice += sample * signal[index - 2 * lag];
      }
      const correlation = (0.72 * once + 0.28 * twice) / (energy * (1 - 2 * lag / signal.length));
      if (correlation > best.correlation) best = { correlation, period: lag / (2 * frequency), bph };
    }
    if (best.correlation >= 0.14) candidates.push(best);
  }
  return candidates.sort((first, second) => second.correlation - first.correlation);
}

function regression(events) {
  // Remove each side's mean before fitting the slope, so beat error cannot bias rate.
  const groups = [[], []];
  for (const event of events) groups[event.parity].push(event);
  if (groups.some((group) => group.length < 4)) return null;
  const centers = groups.map((group) => [
    group.reduce((sum, event) => sum + event.slot, 0) / group.length,
    group.reduce((sum, event) => sum + event.time, 0) / group.length
  ]);
  let covariance = 0;
  let variance = 0;
  for (const { slot, time, parity } of events) {
    const [centerSlot, centerTime] = centers[parity];
    covariance += (slot - centerSlot) * (time - centerTime);
    variance += (slot - centerSlot) ** 2;
  }
  const period = covariance / variance;
  return { period, offsets: centers.map(([slot, time]) => time - period * slot) };
}

function fitBeats(events) {
  let fit = regression(events);
  if (!fit) return null;
  const residual = (event) => event.time - fit.period * event.slot - fit.offsets[event.parity];
  for (let iteration = 0; iteration < 3; iteration++) {
    const scatter = median(events.map((event) => Math.abs(residual(event))));
    const tolerance = Math.min(0.005, Math.max(0.0008, 4.5 * scatter));
    events = events.filter((event) => Math.abs(residual(event)) <= tolerance);
    fit = regression(events);
    if (!fit) return null;
  }
  const jitter = median(events.map((event) => Math.abs(residual(event))));
  return { ...fit, events, jitter };
}

function foldPhase(signal, frequency, period) {
  const bins = Math.round(period * frequency);
  const histogram = new Float64Array(bins);
  for (let index = 0; index < signal.length; index++) {
    const phase = index / (frequency * period);
    histogram[Math.floor((phase % 1) * bins)] += signal[index] ** 2;
  }
  const radius = Math.round(frequency * 0.008);
  let best = 0;
  let maximum = -1;
  let weight = 0;
  for (let index = -radius; index < radius; index++) weight += histogram[(index + bins) % bins];
  for (let index = 0; index < bins; index++) {
    weight += histogram[(index + radius) % bins] - histogram[(index - radius + bins) % bins];
    if (weight > maximum) {
      best = index;
      maximum = weight;
    }
  }
  return period * (best + 0.5) / bins;
}

function collectBeats(envelope, frequency, background, tempo, phase, duration, refined = false) {
  const events = [];
  let expected = 0;
  for (let slot = 0; slot * tempo.period < duration; slot++) {
    const parity = slot % 2;
    const center = (slot * tempo.period + (refined ? tempo.offsets[parity] : phase)) * frequency;
    const radius = (refined ? 0.0045 : 0.026) * frequency;
    if (center - radius < 0.035 * frequency || center + radius >= envelope.length - 0.035 * frequency) continue;
    expected++;
    const index = strongest(envelope, center - radius, center + radius);
    if (envelope[index] < Math.max(1e-7, background * 2.1)) continue;
    events.push({ slot, parity, peak: index, time: finePeak(envelope, index) / frequency });
  }
  return { events, expected };
}

function selectTrack(envelope, frequency, coarse, rates, duration) {
  const tracked = [];
  for (const tempo of tempoCandidates(coarse.signal, coarse.frequency, rates)) {
    const phase = foldPhase(coarse.signal, coarse.frequency, tempo.period);
    const initial = collectBeats(envelope, frequency, coarse.background, tempo, phase, duration);
    const fit = fitBeats(initial.events);
    if (!fit) continue;
    const refined = collectBeats(envelope, frequency, coarse.background, fit, phase, duration, true);
    const precise = fitBeats(refined.events);
    if (!precise) continue;
    const coverage = precise.events.length / refined.expected;
    const nominal = 3600 / tempo.bph;
    const span = precise.events.at(-1).time - precise.events[0].time;
    if (coverage < 0.68 || precise.jitter > 0.0011 || span < 0.78 * duration
      || Math.abs(precise.period / nominal - 1) > 0.009) continue;
    const prominence = median(precise.events.map(({ peak }) => envelope[peak])) / Math.max(1e-8, coarse.background);
    if (prominence < 3) continue;
    const score = tempo.correlation * coverage * (1 - 280 * precise.jitter);
    tracked.push({ ...precise, coverage, prominence, bph: tempo.bph, score });
  }
  // A coherent beat between the slower track's slots rules out its octave alias.
  const distinct = tracked.filter((track) => !tracked.some((other) =>
    other.bph === 2 * track.bph && other.score >= 0.5 * track.score));
  distinct.sort((first, second) => second.score - first.score);
  return { best: distinct[0], ambiguous: distinct.length > 1 && distinct[1].score >= distinct[0].score * 0.87 };
}

function pulseOnset(values, peak, threshold, maxDistance) {
  let index = peak;
  const limit = Math.max(1, peak - maxDistance);
  while (index > limit && values[index - 1] > threshold) index--;
  if (index === limit) return index;
  const fraction = (threshold - values[index - 1]) / (values[index] - values[index - 1]);
  return index - 1 + Math.min(1, Math.max(0, fraction));
}

function pulseProfile(envelope, events, radius) {
  return Array.from({ length: 2 * radius + 1 }, (_, index) =>
    median(events.map(({ peak }) => envelope[peak + index - radius] / envelope[peak])));
}

function recoverPulses(envelope, frequency, background, track, liftAngle) {
  const angle = liftAngle ?? 52;
  const maxDelay = Math.min(0.033, 2 * track.period * Math.asin(angle / 210) / Math.PI);
  const minDelay = Math.max(0.003, 2 * track.period * Math.asin(angle / 740) / Math.PI - 0.0008);
  const radius = Math.round(frequency * 0.034);
  const maxRise = Math.round(frequency * 0.0017);
  const profiles = [0, 1].map((parity) => {
    const events = track.events.filter((event) => event.parity === parity);
    const profile = pulseProfile(envelope, events, radius);
    const baseline = profile.slice(0, Math.round(frequency * 0.006));
    const noise = median(baseline);
    const noiseDeviation = median(baseline.map((level) => Math.abs(level - noise)));
    const threshold = Math.max(1.43 * noise, noise + 6 * noiseDeviation, 0.033);
    const minWidth = Math.max(2, Math.round(frequency * 0.00045));
    const lookAhead = Math.round(frequency * 0.00085);
    const candidates = [];
    for (let index = Math.max(2, radius - Math.round(maxDelay * frequency));
      index < radius - Math.round(minDelay * frequency); index++) {
      const level = profile[index];
      if (level < threshold || profile[index - 1] >= threshold
        || profile.slice(index, index + minWidth).some((value) => value < threshold)) continue;
      const peak = strongest(profile, index, index + lookAhead);
      candidates.push(peak - radius);
    }
    // The averaged pulse can begin as a shoulder when it overlaps the impulse sound.
    for (const offset of candidates) {
      const matches = [];
      const search = Math.round(frequency * 0.001);
      for (const event of events) {
        const position = event.peak + offset;
        const unlock = strongest(envelope, position - search, position + search);
        if (envelope[unlock] < Math.max(1.38 * background, 0.025 * envelope[event.peak])) continue;
        const start = pulseOnset(envelope, unlock, Math.max(background * 1.15, envelope[unlock] * 0.5), maxRise);
        const end = pulseOnset(envelope, event.peak, Math.max(background * 1.15, envelope[event.peak] * 0.5), maxRise);
        matches.push({ ...event, time: start / frequency, lift: (end - start) / frequency });
      }
      if (matches.length < events.length * 0.58) continue;
      const lift = median(matches.map((match) => match.lift));
      const deviation = median(matches.map((match) => Math.abs(match.lift - lift)));
      if (deviation > Math.max(0.00048, lift * 0.075) || lift < minDelay || lift > maxDelay) continue;
      return { profile, matches, lift, deviation };
    }
    return { profile };
  });
  return { profiles, radius };
}

function analyzeBand(samples, sampleRate, band, rates, duration) {
  const filtered = extractEnvelope(samples, sampleRate, band);
  normalizeBackground(filtered.envelope, filtered.frequency);
  const coarse = tempoSignal(filtered.envelope, filtered.frequency);
  const track = selectTrack(filtered.envelope, filtered.frequency, coarse, rates, duration);
  return { ...filtered, ...track, background: coarse.background };
}

export function analyze(samples, sampleRate, settings = {}) {
  const duration = samples.length / sampleRate;
  if (!Number.isFinite(duration) || duration < 6 || duration > 31 || sampleRate < 15000 || sampleRate > 192000) {
    throw new Error("Use a recording between 6 and 30 seconds.");
  }
  const liftAngle = Number(settings.liftAngle) || null;
  if (liftAngle !== null && (liftAngle < 30 || liftAngle > 75)) throw new Error("Enter a lift angle from 30° to 75°.");
  const requestedRate = Number(settings.bph);
  const rates = requestedRate ? [requestedRate] : BEAT_RATES;
  if (rates.some((rate) => !Number.isFinite(rate) || rate < 12000 || rate > 48000)) throw new Error("Enter a supported beat rate.");
  const broad = analyzeBand(samples, sampleRate, [2200, 9200], rates, duration);
  if (broad.rawPeak < 0.00003) throw new Error("The recording is almost silent. Move the watch closer to the microphone.");
  if (broad.clipped > 0.008) throw new Error("The recording clipped. Move the watch slightly away and try again.");
  // A second band above most speech energy can recover beats masked in the broader band.
  const high = sampleRate >= 32000 ? analyzeBand(samples, sampleRate, [7000, 14000], rates, duration) : null;
  const chosen = high?.best && !high.ambiguous && (!broad.best || broad.ambiguous
    || (high.best.score > broad.best.score * 1.12 && high.best.coverage >= broad.best.coverage - 0.16)) ? high : broad;
  const { best: track, ambiguous, envelope, frequency, background, clipped } = chosen;
  if (!track) throw new Error(requestedRate
    ? "No stable beats at that beat rate. Check the BPH and move the watch closer to the microphone."
    : "No stable beat detected. Try a quieter room, move the watch closer, or set its beat rate.");
  if (ambiguous) throw new Error("Two beat rates fit this recording. Set the movement’s BPH and try again.");

  const { profiles, radius } = recoverPulses(envelope, frequency, background, track, liftAngle);
  const unlock = profiles.every((side) => side.matches) ? fitBeats(profiles.flatMap((side) => side.matches)) : null;
  const lift = unlock ? (profiles[0].lift + profiles[1].lift) / 2 : null;
  const reliableUnlock = unlock && Math.abs(unlock.period - track.period) < track.period * 0.00009
    && unlock.jitter < 0.00085 && unlock.events.length >= track.events.length * 0.6
    && Math.abs(profiles[0].lift - profiles[1].lift) < Math.max(0.001, lift * 0.20);
  const timing = reliableUnlock ? unlock : track;
  const nominal = 3600 / track.bph;
  const canEstimateBeatError = track.jitter < 0.00065 && track.coverage >= 0.78;
  const beatError = reliableUnlock || canEstimateBeatError ? Math.abs(timing.offsets[0] - timing.offsets[1]) * 1000 : null;
  const liftAgrees = reliableUnlock && Math.abs(profiles[0].lift - profiles[1].lift) < Math.max(0.001, lift * 0.17);
  const estimate = liftAngle && liftAgrees ? liftAngle / (2 * Math.sin(Math.PI * lift / (2 * timing.period))) : null;
  const amplitude = estimate >= 105 && estimate <= 370 ? estimate : null;
  const rate = (nominal / timing.period - 1) * 86400;

  const points = [...timing.events].sort((first, second) => first.slot - second.slot);
  const meanOffset = (timing.offsets[0] + timing.offsets[1]) / 2;
  const originShift = (timing.period - nominal) * (points[0].slot + points.at(-1).slot) / 2;
  const trace = points.map(({ time, slot, parity }) => ({
    time, parity, offset: (meanOffset + originShift + slot * nominal - time) * 1000
  }));
  const quality = track.coverage >= 0.9 && track.jitter < 0.00055 && track.prominence >= 6 && clipped < 0.001
    ? "Strong signal" : "Usable signal";

  return {
    rate, beatError, amplitude, bph: track.bph, liftAngle, duration, trace, quality,
    coverage: track.coverage, beats: points.length, liftMs: liftAgrees ? lift * 1000 : null,
    profile: profiles.map(({ profile }) => profile), profileFrequency: frequency, profileRadius: radius,
    usedUnlock: Boolean(reliableUnlock), clipped: clipped >= 0.001
  };
}
