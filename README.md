# Watchtime

[Watchtime](https://watchtime.dazhang.app) is a browser timegrapher for Swiss lever mechanical watches. It measures rate (seconds per day), beat error (milliseconds), and estimated balance amplitude (degrees). The microphone recording and signal processing run on the device. You can also analyze a local audio file and share a PNG of the resulting trace and readings.

Wind the watch, choose its movement and position, then place the microphone within a few millimeters of the case. Keep the watch and phone still. Try 12 seconds for a quick measurement or 30 seconds for a repeat or if the tick is faint.

| Preset | Beat rate | Lift angle |
| --- | ---: | --- |
| Longines L888 | 25,200 BPH | 51° assumed from the ETA 2892-A2 |
| Sellita SW200-1 | 28,800 BPH | 50° manufacturer specification |
| Zenith Elite 685 | 28,800 BPH | 53° manufacturer specification |
| Oris Calibre 473 | 28,800 BPH | 51° assumed |

Lift angle is the arc the balance travels during the escapement’s lift and is independent of the watch’s physical position. Watchtime uses 51° when a verified angle is unavailable. Every result records the angle used. Rate is relative to the device’s audio clock and describes one position over one take. Beat error based on the louder pulse is labeled approximate. Amplitude appears only when the unlock and drop can be timed consistently on both sides.

## Development

Run `npm ci`, `npm test`, and `npm run dev`. Open the localhost URL printed by Wrangler. Production is a public Cloudflare Worker at `watchtime.dazhang.app`. Cloudflare Workers Builds runs `npm test` and deploys changes pushed to `main`.

The browser captures PCM with an AudioWorklet. A Web Worker runs two band-pass analyses, normalizes local background levels, tracks recurring tick transients, and fits a common cadence with separate tick and tock offsets. It stacks the two pulse profiles to locate the faint unlock preceding the drop. For a Swiss lever, the amplitude estimate is lift angle divided by twice the sine of π times the lift time divided by the full balance period.

## References

- [Witschi training course, mechanical watches](https://myretrowatches.co.uk/wp-content/uploads/2021/11/Witschi-Training-Course.pdf#page=8)
- [Open Timegrapher’s amplitude method](https://opentimegrapher.org/math/m4-amplitude-and-lift-angle/) and [public validation recordings](https://github.com/peterhudson/timegrapher-corpus)
- [Browser-based tg port](https://github.com/natemac/mac-timegrapher)
- [Longines L888 frequency](https://www.longines.com/es/p/watch-the-longines-master-collection-l2-893-5-97-7) and [ETA 2892-A2 technical communication](https://portal.eta.ch/en/technicaldocuments/index/pdf/id/1649/)
- [Sellita SW200-1 technical documentation](https://www.sellita.ch/scripts/calibres/images/DocTec_SW200-1_7.pdf) and [Zenith Elite technical documentation](https://www.boley.de/downloads/063e8788ae234a8d8eb7443a995eb2fa/ZENITH-672.pdf#page=11)
- [Oris Calibre 473 frequency](https://www.oris.ch/en-BR/worldoforis/movements/calibre-473)
