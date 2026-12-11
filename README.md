# Watchtime

[Watchtime](https://watchtime.dazhang.app) is a browser timegrapher for Swiss lever mechanical watches. It measures rate (seconds per day), beat error (milliseconds), and estimated balance amplitude (degrees). The microphone recording and signal processing run on the device. An optional upload contributes a recording and its measurement details to a private dataset for analysis improvements. You can also analyze a local audio file and share a PNG of the resulting trace and readings.

## Analyzer releases

### 2.1.0 · Competing pulse patterns and quiet watches

- Withholds amplitude when a second well-supported unlock–impulse–drop sequence implies a reading at least 10° different. Both tick and tock need a clear impulse for the competing sequence. The app shows **Competing pulse patterns** when it withholds a reading for this reason.
- A typical tick–tock gap above 10° prevents a **Strong** amplitude label. Small changes between blocks still go through the same median aggregation. Optional uploads retain tick–tock disagreement in both milliseconds and degrees.
- **Benchmarks.** Eight recurring-click controls returned strong readings 22–116° below their programmed amplitudes in v2.0. V2.1 withheld all eight and kept all 40 accurate readings from v2.0 on the 52 new stable cases. The nine public reference windows and all six Oris takes retained their full-recording amplitude estimates. The Oris estimates use an assumed 51° lift angle.
- **Faint recordings.** In 292 synthetic mixes, we varied the whole SW200-1 signal against fixed quiet or voice-like room noise. V2.0 and v2.1 returned the same 137 amplitude estimates, all within 2.4° of the programmed values. At −15 dB in the voice-like mix, 15 seconds recovered amplitude in three of six cases and 30 seconds recovered all six. At −24 dB in the quiet mix, all six still measured rate and withheld amplitude at either duration. These attenuation levels are relative to the generated watch signal.

### 2.0.0 · Three-event amplitude

- Aligns beats at the drop and median-stacks tick and tock separately in up to five frequency bands. It identifies the unlock, impulse, and drop, then calculates amplitude from the unlock-to-drop time and the movement’s lift angle.
- Uses the median lift time across roughly three-second blocks where both sides agree. A 15-second recording needs at least three of five blocks. The app reports block coverage and confidence, and optional uploads carry pulse diagnostics and the analyzer version.
- **Benchmarks.** V2.0 recovered all 12 complete synthetic triplets within 2° and withheld all 16 incomplete cases. V1.0 recovered none of those 12 within 2° and produced readings on three incomplete cases. On eight shared public windows with estimates from both versions, median disagreement with the published `tg` readings fell from 5.8° to 4.4°. All six 15-second Oris uploads yielded estimates. On the two least repeatable Oris takes, the difference between independent half-recordings fell from 75° and 92° to about 2° each.

The [public benchmarks](https://github.com/peterhudson/timegrapher-corpus) are comparisons with another audio analyzer, sometimes against a longer interval than our 15-second clips. Synthetic controls use programmed amplitudes. The Oris uploads test repeatability and pulse recovery.

## Measuring a watch

Wind the watch, choose its movement and position, then place the microphone within a few millimeters of the case. Keep the watch and phone still. Try 15 seconds for a quick measurement or 30 seconds for a repeat or if the tick is faint.

| Preset | Beat rate | Lift angle |
| --- | ---: | --- |
| Longines L888 | 25,200 BPH | 51° assumed from the ETA 2892-A2 |
| Sellita SW200-1 | 28,800 BPH | 50° manufacturer specification |
| Zenith Elite 685 | 28,800 BPH | 53° manufacturer specification |
| Oris Calibre 473 | 28,800 BPH | 51° assumed |

Lift angle is the arc the balance travels during the escapement’s lift and is independent of the watch’s physical position. Watchtime uses 51° when a verified angle is unavailable. Every result records the angle used. Rate is relative to the device’s audio clock and describes one position over one take. Beat error based on the louder pulse is labeled approximate. Amplitude requires a repeatable three-event sequence on both tick and tock.

## Development

Run `npm ci`, `npm test`, and `npm run dev`. Open the localhost URL printed by Wrangler. Production is a public Cloudflare Worker at `watchtime.dazhang.app`. Cloudflare Workers Builds runs `npm test` and deploys changes pushed to `main`.

The browser captures PCM with an AudioWorklet. A Web Worker normalizes the background and fits the cadence with separate tick and tock offsets. The automated tests include quiet recordings with modest amplitude drift, recurring clicks, missing pulses, obstructed blocks, beat-rate aliases, clipping, and recording metadata.

## Recording dataset

Use **Cloudflare → Storage & databases → D1 → `watchtime-recordings` → Console** to query the dataset. The private R2 bucket `watchtime-recordings` holds 32-bit float mono WAVs at the browser's capture sample rate. D1 stores the R2 object key, SHA-256 checksum, and metadata, including the selected watch settings, capture settings the browser reported, and timing metrics or the analysis failure. `amplitude_degrees IS NULL` includes both unresolved readings and failed analyses. `analysis_status` distinguishes them.

```sql
SELECT received_at, movement, position, analyzer_version, analysis_status,
       amplitude_degrees, rate_seconds_per_day, object_key
FROM recordings
ORDER BY received_at DESC
LIMIT 20;
```

```sql
SELECT analyzer_version,
       COUNT(amplitude_degrees) AS with_amplitude,
       COUNT(*) - COUNT(amplitude_degrees) AS without_amplitude
FROM recordings
GROUP BY analyzer_version;
```

Run the same queries from the checkout with your Wrangler login. Download a recording using the `object_key` from D1.

```sh
npx wrangler d1 execute watchtime-recordings --remote --command 'SELECT * FROM recordings LIMIT 5'
mkdir -p .recordings
watchtime_object_key='recordings/<id>.wav' # Use the object_key from the query.
npx wrangler r2 object get "watchtime-recordings/$watchtime_object_key" --remote --file ".recordings/${watchtime_object_key##*/}"
```

Apply migrations before serving an updated schema. For local development, run `npx wrangler d1 migrations apply watchtime-recordings --local` before `npm run dev`. Increment `ANALYZER_VERSION` in `public/signal.js` whenever analysis behavior changes so recordings retain the provenance of their original estimates. Keep corpus files out of the public source repository.

## References

- [Witschi training course, mechanical watches](https://myretrowatches.co.uk/wp-content/uploads/2021/11/Witschi-Training-Course.pdf#page=8)
- [Open Timegrapher’s amplitude method](https://opentimegrapher.org/math/m4-amplitude-and-lift-angle/) and [public validation recordings](https://github.com/peterhudson/timegrapher-corpus)
- [Browser-based tg port](https://github.com/natemac/mac-timegrapher)
- [Longines L888 frequency](https://www.longines.com/es/p/watch-the-longines-master-collection-l2-893-5-97-7) and [ETA 2892-A2 technical communication](https://portal.eta.ch/en/technicaldocuments/index/pdf/id/1649/)
- [Sellita SW200-1 technical documentation](https://www.sellita.ch/scripts/calibres/images/DocTec_SW200-1_7.pdf) and [Zenith Elite technical documentation](https://www.boley.de/downloads/063e8788ae234a8d8eb7443a995eb2fa/ZENITH-672.pdf#page=11)
- [Oris Calibre 473 frequency](https://www.oris.ch/en-BR/worldoforis/movements/calibre-473)
