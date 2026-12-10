import { analyze } from "./signal.js";

self.onmessage = ({ data: { samples, sampleRate, settings } }) => {
  try {
    const start = performance.now();
    const reading = analyze(samples, sampleRate, settings);
    self.postMessage({ reading, analysisMs: performance.now() - start });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
