import { ANALYZER_VERSION, BEAT_RATES } from "./signal.js";
import { traceChart, pulseChart, formatRate, renderReport } from "./chart.js";
import { DEFAULT_RECORDING_SECONDS, recordingWav } from "./recording-format.js";
import { showContribution } from "./contribution.js";

const get = (id) => document.getElementById(id);
const form = get("measure-form");
const fields = get("settings");
const bph = get("bph");
const lift = get("lift");
const movement = get("movement");
const canvas = get("chart");
const guide = get("guide");
const share = get("share");
const defaultLift = 51;
const presets = {
  l888: { bph: 25200, lift: 51, assumed: true, name: "Longines L888" },
  sw200: { bph: 28800, lift: 50, name: "Sellita SW200-1" },
  elite685: { bph: 28800, lift: 53, name: "Zenith Elite 685" },
  oris473: { bph: 28800, lift: 51, assumed: true, name: "Oris Calibre 473" }
};

function demo() {
  const duration = DEFAULT_RECORDING_SECONDS;
  const rate = 6;
  const beatError = 0.4;
  const trace = Array.from({ length: duration * 8 - 1 }, (_, index) => {
    const time = 0.14 + index / 8;
    const parity = index % 2;
    return { time, parity, offset: (time - duration / 2) * rate / 86.4 + (parity - 0.5) * beatError
      + 0.052 * Math.sin(1.82 * index) + 0.026 * Math.sin(0.37 * index) };
  });
  const profile = [0, 1].map((side) => Array.from({ length: 681 }, (_, index) => {
    const ms = (index - 340) / 10;
    const pulse = (center, width) => Math.exp(-((ms - center) ** 2) / width);
    return Math.min(1, 0.015 + 0.013 * Math.abs(Math.sin(ms * 7.1 + side))
      + 0.19 * pulse(-7.45 + 0.24 * side, 0.3)
      + (0.32 - side * 0.13) * pulse(-4.2, 0.47)
      + 0.94 * pulse(side * 0.25, 0.48)
      + 0.17 * pulse(1.3, 0.3));
  }));
  return { rate, beatError, amplitude: 278, duration, trace, profile, profileRadius: 340,
    profileFrequency: 10000, usedUnlock: true, bph: 28800, liftAngle: 52, position: "Dial up", demo: true };
}

let result = demo();
let job = null;
let plot = "trace";
let report = null;
let assumed = true;
let failedAnalysis = false;

for (const rate of BEAT_RATES) bph.add(new Option(rate.toLocaleString("en-US"), rate));
const setError = (message) => {
  get("error").textContent = message;
  get("error").hidden = !message;
};

function liftHelp() {
  const preset = presets[movement.value];
  get("angle-help").textContent = !lift.value
    ? "51° assumed unless you enter a lift angle."
    : assumed ? "51° assumed for this movement. Edit if verified."
      : Number(lift.value) === preset?.lift && !preset.assumed ? "Lift angle from the manufacturer."
        : "Movement specification used to estimate amplitude.";
}

movement.addEventListener("change", () => {
  const preset = presets[movement.value];
  bph.value = preset?.bph ?? "";
  lift.value = preset?.lift ?? "";
  assumed = !preset || Boolean(preset.assumed);
  liftHelp();
});
lift.addEventListener("input", () => {
  assumed = !lift.value;
  liftHelp();
});
get("guide-button").addEventListener("click", () => guide.showModal());

function draw() {
  const { width, height } = canvas.getBoundingClientRect();
  if (!(width > 0 && height > 0)) return;
  const scale = Math.min(devicePixelRatio || 1, 3);
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  (plot === "trace" ? traceChart : pulseChart)(ctx, width, height, result);
}

function changePlot(selection) {
  plot = selection;
  const trace = selection === "trace";
  get("show-trace").setAttribute("aria-pressed", trace);
  get("show-profile").setAttribute("aria-pressed", !trace);
  get("trace-title").textContent = trace ? "Timing trace" : "Beat profile";
  get("trace-description").textContent = trace ? "Beat timing relative to the nominal rate." : "Typical tick and tock, aligned at the loudest pulse.";
  get("plot-label").textContent = trace ? "TIMING OFFSET · MS" : "RELATIVE PULSE LEVEL";
  canvas.setAttribute("aria-label", trace ? "Timing offsets of tick and tock over the recording." : "Median acoustic envelope for tick and tock.");
  draw();
}
get("show-trace").addEventListener("click", () => changePlot("trace"));
get("show-profile").addEventListener("click", () => changePlot("profile"));
new ResizeObserver(draw).observe(canvas);
document.fonts.ready.then(draw);

function render() {
  const badge = get("result-badge");
  badge.dataset.kind = job ? "working" : result?.demo ? "sample" : result ? "measured" : "empty";
  badge.textContent = job ? "In progress" : result?.demo ? "Demo recording" : result?.quality ?? (failedAnalysis ? "No reading" : "Ready");
  get("rate").textContent = result ? formatRate(result.rate) : "—";
  get("beat").textContent = result?.beatError == null ? "—" : result.beatError.toFixed(1);
  get("amplitude").textContent = result?.amplitude == null ? "—" : Math.round(result.amplitude);
  get("rate-note").textContent = result && Math.abs(result.rate) >= 0.5
    ? result.rate > 0 ? "Daily gain" : "Daily loss" : "Daily gain or loss";
  get("beat-note").textContent = result?.beatError != null && !result.usedUnlock ? "Approx. from louder click"
    : result && result.beatError === null ? "Unclear tick–tock timing" : "Tick–tock asymmetry";
  const evidence = result?.amplitudeEvidence;
  get("amplitude-note").textContent = evidence?.reason === "competing triplets" ? "Competing pulse patterns"
    : result && result.amplitude === null ? "Pulses unresolved"
    : evidence ? (evidence.status === "strong" ? "Strong" : "Usable") + " · "
      + evidence.supportedBlocks + "/" + evidence.totalBlocks + " blocks" : "Estimated balance swing";
  get("plot-duration").textContent = result ? Math.round(result.duration) + (result.demo ? " s sample" : " s recorded") : "—";
  const metadata = result ? [
    result.bph.toLocaleString("en-US") + " BPH", result.position,
    result.liftAngle + "° lift" + (result.assumed ? " (assumed)" : "")
  ] : [];
  get("trace-meta").replaceChildren(...metadata.map((value) => {
    const span = document.createElement("span");
    span.textContent = value;
    return span;
  }));
  if (result?.demo) {
    get("measurement-note").textContent = "Example values from a simulated watch. Record your own watch to get a reading.";
  } else if (result) {
    const parts = [result.watch || result.movement, Math.round(result.coverage * 100) + "% of beats tracked"];
    if (result.clipped) parts.push("Some clipping detected");
    if (result.amplitude === null) parts.push("Try a closer microphone or a 30-second reading for amplitude");
    get("measurement-note").textContent = parts.filter(Boolean).join(" · ");
  } else {
    get("measurement-note").textContent = "";
  }
  share.disabled = !report || Boolean(job);
  get("show-profile").disabled = !result;
  if (!result && plot === "pulse") changePlot("trace");
  else draw();
}

function settings() {
  return {
    watch: get("watch").value.trim(),
    position: get("position").value,
    duration: Number(get("duration").value),
    bph: Number(bph.value),
    liftAngle: Number(lift.value || defaultLift),
    assumed: !lift.value || assumed,
    movement: presets[movement.value]?.name ?? ""
  };
}

function startJob(source) {
  const next = { parameters: settings(), source };
  job = next;
  result = null;
  report = null;
  failedAnalysis = false;
  showContribution(null);
  fields.disabled = true;
  get("start").hidden = true;
  get("upload").hidden = true;
  get("cancel").hidden = false;
  get("recording").hidden = false;
  get("progress").value = 0;
  get("progress").max = next.parameters.duration;
  get("elapsed").textContent = "";
  get("level").value = 0;
  get("record-label").textContent = source === "Microphone recording" ? "Waiting for microphone…" : "Reading audio file…";
  setError("");
  render();
  return next;
}

function closeCapture(active) {
  clearTimeout(active.captureTimeout);
  if (active.node) {
    active.node.onprocessorerror = null;
    active.node.port.onmessage = null;
    active.node.disconnect();
    active.node = null;
  }
  active.stream?.getTracks().forEach((track) => track.stop());
  if (active.context && active.context.state !== "closed") active.context.close().catch(() => {});
}

function finish(active, error, reading, diagnostics = {}) {
  if (job !== active) return;
  closeCapture(active);
  active.worker?.terminate();
  clearTimeout(active.analysisTimeout);
  job = null;
  fields.disabled = false;
  get("start").hidden = false;
  get("upload").hidden = false;
  get("cancel").hidden = true;
  get("recording").hidden = true;
  if (error) setError(error);
  if (active.wav && (reading || error)) {
    failedAnalysis = !reading;
    const settings = active.parameters;
    showContribution({
      id: crypto.randomUUID(),
      wav: active.wav,
      metadata: {
        recordedAt: active.recordedAt,
        durationSeconds: settings.duration,
        sampleRateHz: active.sampleRate,
        movement: settings.movement,
        watchName: settings.watch,
        position: settings.position,
        requestedBph: settings.bph || null,
        liftAngleDegrees: settings.liftAngle,
        liftAngleAssumed: settings.assumed,
        capture: active.captureSettings,
        analysis: {
          version: diagnostics.analysisVersion ?? ANALYZER_VERSION,
          status: reading ? "measured" : "failed",
          processingMs: diagnostics.analysisMs ?? null,
          detectedBph: reading?.bph,
          rateSecondsPerDay: reading?.rate,
          beatErrorMs: reading?.beatError,
          amplitudeDegrees: reading?.amplitude,
          quality: reading?.quality,
          coverage: reading?.coverage,
          beats: reading?.beats,
          liftMs: reading?.liftMs,
          amplitudeEvidence: reading?.amplitudeEvidence,
          usedUnlock: reading?.usedUnlock,
          clipped: reading?.clipped,
          error: error || null
        }
      }
    });
  }
  if (reading) {
    result = { ...active.parameters, ...reading, source: active.source, timestamp: Date.now() };
    get("announce").textContent = "Recording complete. Rate " + formatRate(result.rate) + " seconds per day.";
    const current = result;
    renderReport(current).then((blob) => {
      if (current !== result) return;
      report = blob;
      share.disabled = false;
    }).catch(() => {
      if (current === result) get("announce").textContent = "Could not prepare the share image.";
    });
    if (matchMedia("(max-width: 670px)").matches) {
      get("trace-title").scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
    }
  }
  render();
}

function runAnalysis(active, samples, sampleRate) {
  if (job !== active) return;
  closeCapture(active);
  if (active.source === "Microphone recording") {
    active.sampleRate = sampleRate;
    active.wav = recordingWav(samples, sampleRate);
  }
  get("record-label").textContent = "Analyzing beat timing…";
  get("progress").value = get("progress").max;
  const worker = new Worker("/analyzer.js", { type: "module" });
  active.worker = worker;
  worker.onmessage = ({ data }) => finish(active, data.error, data.reading, data);
  worker.onerror = () => finish(active, "The audio analyzer could not start. Reload the page and try again.");
  active.analysisTimeout = setTimeout(() => finish(active, "Analysis timed out. Try a 15-second recording."), 10000);
  worker.postMessage({ samples, sampleRate, settings: active.parameters }, [samples.buffer]);
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (job) return;
  if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext || !window.AudioWorkletNode) {
    setError("Microphone capture needs a recent browser over HTTPS. You can also analyze an audio file.");
    return;
  }
  const active = startJob("Microphone recording");
  try {
    const context = active.context = new AudioContext({ latencyHint: "interactive" });
    const resumed = context.resume();
    const microphone = navigator.mediaDevices.getUserMedia({
      audio: { channelCount: { ideal: 1 }, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      video: false
    }).then((stream) => {
      if (job !== active) {
        stream.getTracks().forEach((track) => track.stop());
        return null;
      }
      active.stream = stream;
      return stream;
    });
    const [stream] = await Promise.all([microphone, resumed]);
    if (job !== active || !stream) return;
    await context.audioWorklet.addModule("/capture.js");
    if (job !== active) return;
    const track = stream.getAudioTracks()[0];
    const { sampleRate, channelCount, echoCancellation, noiseSuppression, autoGainControl } = track.getSettings();
    active.captureSettings = { inputSampleRateHz: sampleRate, channelCount, echoCancellation, noiseSuppression, autoGainControl };
    const source = context.createMediaStreamSource(stream);
    const node = active.node = new AudioWorkletNode(context, "pulse-capture", {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
      channelCount: 1, channelCountMode: "explicit",
      processorOptions: { frames: Math.round(active.parameters.duration * context.sampleRate) }
    });
    node.port.onmessage = ({ data }) => {
      if (job !== active) return;
      if (data.samples) {
        try { runAnalysis(active, data.samples, context.sampleRate); }
        catch { finish(active, "Could not start analysis. Reload the page and try again."); }
        return;
      }
      get("progress").value = data.elapsed;
      get("elapsed").textContent = Math.floor(data.elapsed) + " / " + active.parameters.duration + " s";
      get("level").value = Math.min(1, Math.max(0, (20 * Math.log10(Math.max(data.peak, 1e-7)) + 65) / 60));
    };
    node.onprocessorerror = () => finish(active, "The microphone recording stopped unexpectedly.");
    track.addEventListener("ended", () => finish(active, "The microphone disconnected. Try another recording."));
    // The worklet sends PCM to the page and leaves the audio output silent.
    source.connect(node);
    active.recordedAt = new Date().toISOString();
    node.connect(context.destination);
    get("record-label").textContent = "Listening…";
    get("announce").textContent = "Recording started.";
    active.captureTimeout = setTimeout(() => finish(active, "The microphone stopped responding. Keep this page open and try again."),
      (active.parameters.duration + 8) * 1000);
  } catch (error) {
    const messages = {
      NotAllowedError: "Microphone access was denied. In Safari, open the page settings and allow the microphone.",
      NotFoundError: "No microphone was found. Connect one or analyze an audio file.",
      NotReadableError: "The microphone is unavailable. Close other recording apps and try again."
    };
    finish(active, messages[error.name] || "Could not start the microphone. Reload the page or try an audio file.");
  }
});

get("cancel").addEventListener("click", () => {
  if (job) finish(job);
  get("announce").textContent = "Recording canceled.";
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && job?.source === "Microphone recording" && !job.worker) {
    finish(job, "Recording stopped because the page went into the background.");
  }
});

get("upload").addEventListener("click", () => get("file").click());
get("file").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file || job || !form.reportValidity()) return;
  if (file.size > 25 * 1024 * 1024) {
    setError("Choose an audio file smaller than 25 MB.");
    return;
  }
  const active = startJob("Audio file");
  try {
    active.context = new AudioContext();
    const bytes = await file.arrayBuffer();
    if (job !== active) return;
    const audio = await active.context.decodeAudioData(bytes);
    if (job !== active) return;
    const frameCount = Math.min(audio.length, audio.sampleRate * active.parameters.duration);
    runAnalysis(active, audio.getChannelData(0).slice(0, frameCount), audio.sampleRate);
  } catch {
    finish(active, "Could not decode that file. Try a WAV or M4A recording.");
  }
});

share.addEventListener("click", async () => {
  if (!report) return;
  const file = new File([report], "watchtime-result.png", { type: "image/png" });
  try {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: "Watchtime result" });
      return;
    }
  } catch (error) {
    if (error.name === "AbortError") return;
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
});
render();
