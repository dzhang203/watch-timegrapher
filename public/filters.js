export function biquad(sampleRate, frequency, highpass) {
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
