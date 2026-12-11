import { analyze, ANALYZER_VERSION } from "./signal.js";

self.onmessage = ({ data: { samples, sampleRate, settings } }) => {
  const start = performance.now();
  try {
    const reading = analyze(samples, sampleRate, settings);
    self.postMessage({ reading, analysisVersion: ANALYZER_VERSION, analysisMs: performance.now() - start });
  } catch (error) {
    self.postMessage({ error: error.message, analysisVersion: ANALYZER_VERSION, analysisMs: performance.now() - start });
  }
};
