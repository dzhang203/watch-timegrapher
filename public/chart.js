import { DEFAULT_RECORDING_SECONDS } from "./recording-format.js";

const COLORS = {
  paper: "#252923", grid: "#42483e", axis: "#6b7063", text: "#d2d0be",
  sides: ["#edab70", "#a9be9d"]
};

function grid(ctx, width, height, xUnit, yUnit, xTicks, yTicks, yFormat) {
  const left = 40;
  const right = width - 14;
  const top = 9;
  const bottom = height - 25;
  const x = (value) => left + (right - left) * xUnit(value);
  const y = (value) => bottom - (bottom - top) * yUnit(value);
  ctx.font = '11px "DM Sans", sans-serif';
  ctx.lineWidth = 1;
  ctx.fillStyle = COLORS.text;
  for (const tick of yTicks) {
    const row = Math.round(y(tick)) + 0.5;
    ctx.beginPath();
    ctx.strokeStyle = tick === 0 ? COLORS.axis : COLORS.grid;
    ctx.moveTo(left, row);
    ctx.lineTo(right, row);
    ctx.stroke();
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillText(yFormat(tick), left - 7, row);
  }
  for (const { value, label } of xTicks) {
    const column = Math.round(x(value)) + 0.5;
    ctx.beginPath();
    ctx.strokeStyle = COLORS.grid;
    ctx.moveTo(column, top);
    ctx.lineTo(column, bottom);
    ctx.stroke();
    ctx.textAlign = value === xTicks[0].value ? "left" : value === xTicks.at(-1).value ? "right" : "center";
    ctx.textBaseline = "top";
    ctx.fillText(label, column, bottom + 8);
  }
  return { x, y };
}

export function traceChart(ctx, width, height, reading) {
  const duration = reading?.duration ?? DEFAULT_RECORDING_SECONDS;
  const peak = reading ? Math.max(...reading.trace.map(({ offset }) => Math.abs(offset))) : 1;
  const half = Math.max(1, 0.5 * Math.ceil(peak * 2.16));
  const step = duration > 20 ? 5 : 3;
  const xTicks = [];
  for (let value = 0; value <= duration + 0.01; value += step) xTicks.push({ value, label: value + " s" });
  const { x, y } = grid(ctx, width, height, (t) => t / duration, (offset) => (offset + half) / (2 * half),
    xTicks, [-half, -half / 2, 0, half / 2, half], (value) => value > 0 ? "+" + value : String(value));
  if (!reading) {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("Your recording will appear here", (width + 24) / 2, (height - 16) / 2 - 13);
    return;
  }
  for (const point of reading.trace) {
    ctx.fillStyle = COLORS.sides[point.parity];
    ctx.beginPath();
    ctx.arc(x(point.time), y(point.offset), width < 370 ? 1.65 : 2, 0, 2 * Math.PI);
    ctx.fill();
  }
}

export function pulseChart(ctx, width, height, reading) {
  if (!reading) return traceChart(ctx, width, height, null);
  const limit = 24;
  const { x, y } = grid(ctx, width, height, (ms) => (ms + limit) / (2 * limit), (level) => level,
    [-24, -12, 0, 12, 24].map((value) => ({ value, label: value + " ms" })), [0, 0.25, 0.5, 0.75, 1],
    (value) => Math.round(value * 100) + "%");
  for (const [parity, profile] of reading.profile.entries()) {
    ctx.strokeStyle = COLORS.sides[parity];
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    let started = false;
    for (const [index, level] of profile.entries()) {
      const ms = (index - reading.profileRadius) * 1000 / reading.profileFrequency;
      if (Math.abs(ms) > limit) continue;
      if (started) ctx.lineTo(x(ms), y(Math.min(1, level)));
      else ctx.moveTo(x(ms), y(Math.min(1, level)));
      started = true;
    }
    ctx.stroke();
  }
}

export function formatRate(rate) {
  const rounded = Math.round(rate);
  return (rounded > 0 ? "+" : "") + (rounded < 0 ? "−" + Math.abs(rounded) : rounded);
}

export async function renderReport(reading) {
  await document.fonts.ready;
  const canvas = document.createElement("canvas");
  canvas.width = 1440;
  canvas.height = 960;
  const ctx = canvas.getContext("2d");
  ctx.scale(2, 2);
  ctx.fillStyle = "#f7f5ef";
  ctx.fillRect(0, 0, 720, 480);
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.fillStyle = "#b4482e";
  ctx.font = '700 15px "DM Sans", sans-serif';
  ctx.fillText("WATCHTIME", 26, 21);
  ctx.fillStyle = "#292720";
  ctx.font = '36px "Instrument Serif", Georgia, serif';
  ctx.fillText(reading.watch || reading.movement || "Watch timing report", 26, 45, 663);
  ctx.fillStyle = "#6a655a";
  ctx.font = '13px "DM Sans", sans-serif';
  const meta = [reading.movement, reading.position, reading.bph.toLocaleString("en-US") + " BPH",
    reading.liftAngle + "° lift" + (reading.assumed ? " (assumed)" : ""), Math.round(reading.duration) + " s"];
  ctx.fillText(meta.filter(Boolean).join("  ·  "), 26, 87, 663);
  const values = [
    ["Rate", formatRate(reading.rate) + " s/day"],
    ["Beat error" + (reading.beatError !== null && !reading.usedUnlock ? " (approx.)" : ""),
      reading.beatError === null ? "Unavailable" : reading.beatError.toFixed(1) + " ms"],
    ["Amplitude (estimate)", reading.amplitude === null ? "Unavailable" : Math.round(reading.amplitude) + "°"]
  ];
  for (const [index, [label, value]] of values.entries()) {
    const left = 26 + 226 * index;
    ctx.fillStyle = "#fffdfa";
    ctx.beginPath();
    ctx.roundRect(left, 114, 216, 76, 9);
    ctx.fill();
    ctx.fillStyle = "#6a655a";
    ctx.font = '13px "DM Sans", sans-serif';
    ctx.fillText(label, left + 12, 125);
    ctx.fillStyle = "#292720";
    ctx.font = '30px "Instrument Serif", Georgia, serif';
    ctx.fillText(value, left + 12, 146);
  }
  ctx.fillStyle = COLORS.paper;
  ctx.beginPath();
  ctx.roundRect(26, 205, 668, 208, 10);
  ctx.fill();
  ctx.save();
  ctx.translate(32, 222);
  traceChart(ctx, 654, 180, reading);
  ctx.restore();
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = '12px "DM Sans", sans-serif';
  ctx.fillStyle = "#6a655a";
  ctx.fillText("Timing offset in ms  ·  " + reading.quality + "  ·  " + reading.source, 26, 424);
  ctx.fillText(new Date(reading.timestamp).toLocaleString() + "  ·  watchtime.dazhang.app", 26, 448);
  return new Promise((resolve, reject) => canvas.toBlob(
    (blob) => blob ? resolve(blob) : reject(new Error("Could not create the result image.")), "image/png"));
}
