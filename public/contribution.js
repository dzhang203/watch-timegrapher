const root = document.getElementById("contribution");
const button = document.getElementById("contribute");
const progress = document.getElementById("contribution-progress");
const note = document.getElementById("contribution-note");
const status = document.getElementById("contribution-status");
const details = "Sends audio, which may include nearby voices, and watch settings for analysis improvements.";
let current = null;

export function showContribution(recording) {
  current = recording;
  root.hidden = !recording;
  button.hidden = false;
  button.disabled = false;
  note.hidden = false;
  note.textContent = details;
  progress.hidden = true;
  status.hidden = true;
  status.dataset.state = "";
  status.querySelector("span").textContent = "";
}

button.addEventListener("click", () => {
  const recording = current;
  if (!recording || button.disabled) return;
  const xhr = new XMLHttpRequest();
  xhr.open("POST", "/api/recordings");
  xhr.timeout = 90000;
  xhr.responseType = "json";
  xhr.setRequestHeader("Content-Type", recording.wav.type);
  xhr.setRequestHeader("X-Watchtime-Recording-Id", recording.id);
  xhr.setRequestHeader("X-Watchtime-Metadata", encodeURIComponent(JSON.stringify(recording.metadata)));

  const statusText = status.querySelector("span");
  button.disabled = true;
  status.hidden = false;
  status.dataset.state = "sending";
  statusText.textContent = "Uploading…";
  progress.hidden = false;
  progress.value = 0;

  xhr.upload.onprogress = ({ lengthComputable, loaded, total }) => {
    if (recording !== current || !lengthComputable || !total) return;
    const percent = Math.min(100, Math.round(100 * loaded / total));
    progress.value = percent;
    statusText.textContent = percent === 100 ? "Saving…" : "Uploading… " + percent + "%";
  };

  function failed(message) {
    if (recording !== current) return;
    status.dataset.state = "failed";
    statusText.textContent = message;
    progress.hidden = true;
    button.disabled = false;
  }

  xhr.onload = () => {
    if (recording !== current) return;
    if (xhr.status < 200 || xhr.status >= 300 || xhr.response?.id !== recording.id) {
      failed(xhr.response?.error || "Upload failed. Tap to retry.");
      return;
    }
    current = null;
    button.hidden = true;
    progress.hidden = true;
    note.hidden = true;
    status.dataset.state = "done";
    statusText.textContent = "Recording uploaded";
  };
  xhr.onerror = xhr.ontimeout = () => failed("Upload interrupted. Tap to retry.");
  try {
    xhr.send(recording.wav);
  } catch {
    failed("Upload failed. Tap to retry.");
  }
});
