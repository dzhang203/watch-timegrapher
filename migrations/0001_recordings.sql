CREATE TABLE recordings (
  id TEXT PRIMARY KEY NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  received_at TEXT NOT NULL,
  audio_sha256 TEXT NOT NULL,
  metadata_json TEXT NOT NULL CHECK (json_valid(metadata_json)),
  recorded_at TEXT GENERATED ALWAYS AS (json_extract(metadata_json, '$.recordedAt')),
  duration_seconds INTEGER GENERATED ALWAYS AS (json_extract(metadata_json, '$.durationSeconds')),
  sample_rate_hz INTEGER GENERATED ALWAYS AS (json_extract(metadata_json, '$.sampleRateHz')),
  movement TEXT GENERATED ALWAYS AS (json_extract(metadata_json, '$.movement')),
  watch_name TEXT GENERATED ALWAYS AS (json_extract(metadata_json, '$.watchName')),
  position TEXT GENERATED ALWAYS AS (json_extract(metadata_json, '$.position')),
  requested_bph INTEGER GENERATED ALWAYS AS (json_extract(metadata_json, '$.requestedBph')),
  detected_bph INTEGER GENERATED ALWAYS AS (json_extract(metadata_json, '$.analysis.detectedBph')),
  lift_angle_degrees REAL GENERATED ALWAYS AS (json_extract(metadata_json, '$.liftAngleDegrees')),
  lift_angle_assumed INTEGER GENERATED ALWAYS AS (json_extract(metadata_json, '$.liftAngleAssumed')),
  analyzer_version TEXT GENERATED ALWAYS AS (json_extract(metadata_json, '$.analysis.version')) NOT NULL,
  analysis_status TEXT GENERATED ALWAYS AS (json_extract(metadata_json, '$.analysis.status')) NOT NULL,
  rate_seconds_per_day REAL GENERATED ALWAYS AS (json_extract(metadata_json, '$.analysis.rateSecondsPerDay')),
  beat_error_ms REAL GENERATED ALWAYS AS (json_extract(metadata_json, '$.analysis.beatErrorMs')),
  amplitude_degrees REAL GENERATED ALWAYS AS (json_extract(metadata_json, '$.analysis.amplitudeDegrees')),
  quality TEXT GENERATED ALWAYS AS (json_extract(metadata_json, '$.analysis.quality'))
) STRICT;

CREATE INDEX recordings_by_version_amplitude ON recordings (analyzer_version, amplitude_degrees);
CREATE INDEX recordings_by_movement_date ON recordings (movement, received_at DESC);
