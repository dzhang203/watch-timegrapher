export const DEFAULT_RECORDING_SECONDS = 15;
export const RECORDING_DURATIONS = [DEFAULT_RECORDING_SECONDS, 30];
export const WAV_HEADER_BYTES = 58;

const encoder = new TextEncoder();
const littleEndian = new Uint8Array(Uint16Array.of(1).buffer)[0] === 1;

export function wavHeader(sampleRate, frames) {
  const header = new Uint8Array(WAV_HEADER_BYTES);
  const view = new DataView(header.buffer);
  const bytes = frames * Float32Array.BYTES_PER_ELEMENT;
  header.set(encoder.encode("RIFF"), 0);
  view.setUint32(4, WAV_HEADER_BYTES + bytes - 8, true);
  header.set(encoder.encode("WAVEfmt "), 8);
  view.setUint32(16, 18, true);
  view.setUint16(20, 3, true); // IEEE floating-point PCM
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 32, true);
  view.setUint16(36, 0, true);
  header.set(encoder.encode("fact"), 38);
  view.setUint32(42, 4, true);
  view.setUint32(46, frames, true);
  header.set(encoder.encode("data"), 50);
  view.setUint32(54, bytes, true);
  return header;
}

export function recordingWav(samples, sampleRate) {
  let pcm = samples;
  if (!littleEndian) {
    const bytes = new ArrayBuffer(samples.byteLength);
    const view = new DataView(bytes);
    for (let index = 0; index < samples.length; index++) view.setFloat32(index * 4, samples[index], true);
    pcm = bytes;
  }
  // Blob snapshots the samples before the analyzer takes ownership of the PCM buffer.
  return new Blob([wavHeader(sampleRate, samples.length), pcm], { type: "audio/wav" });
}
