# Watchtime

[Watchtime](https://watchtime.dazhang.app) is a browser timegrapher for Swiss lever mechanical watches. It measures rate (seconds per day), beat error (milliseconds), and estimated balance amplitude (degrees). The microphone recording and signal processing run on the device. An optional upload contributes a recording and its measurement details to a private dataset for analysis improvements. You can also analyze a local audio file and share a PNG of the resulting trace and readings.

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

The browser captures PCM with an AudioWorklet. A Web Worker normalizes the background and fits a common cadence with separate tick and tock offsets. Analyzer v2.0 uses that cadence to estimate amplitude in three steps.

1. Align beats at the drop and median-stack tick and tock separately in up to five frequency bands. Group nearby onsets across bands and search for three ordered transients. The impulse anchors the sequence, and the lift time runs from unlock to drop.
2. Confirm the sequence in roughly three-second blocks. Screen each block for tick–tock lift-time agreement, an unlock visible above its band’s background, and an impulse distinct from ringing. Reject outlying blocks and withhold the reading if fewer than 60% agree or a competing sequence remains.
3. Convert the median accepted lift time to amplitude using the movement’s lift angle and balance period. The result shows block coverage and pulse confidence. Contributions store the analyzer version, accepted block lift times, tick–tock timing difference, and unlock strength.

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
