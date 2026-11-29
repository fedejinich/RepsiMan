# Stage 1 measurements

## Exploratory baseline, November 29, 2026

The deployed practice lobby returned `acceptingRuns=false`; the one normal join attempt returned “La consola está ocupada”. No retry, eviction, production score, or deployment change. **No deployed active-race trace**. Separate local relay on the same Mac used the deployed game HTTP origin, host picker copy and byte-identical `server.py`, `game.py`, `client.js` and `capture.js` from `676bda8`. A live gameplay session shared the host during the baseline attempt. Client Chrome 158.0.8127.37, 850 x 850, 60 Hz tab capture. Load averages at end: 3.55 / 6.29 / 10.54 on 8 logical CPUs.

| Direct loopback, one run | Measurement |
| --- | ---: |
| Active ticks | 256 to 497 |
| Wall / guest seconds | 4.025 / 4.021 |
| Distinct images / fps | 80 / 19.95 |
| p50 / p95 / p99 interval | 49.9 / 57.1 / 65.8 ms |
| Stalls >100 ms / longest complete interval | 0 / 65.8 ms |
| Partial edge holds | 48.0 / 18.0 ms |
| Scheduled uncovered audio | 2.1 ms |

This short diagnostic predated tab PCM capture and sham-controlled jumps. No audible dropout or input-latency conclusion follows. The seat was released for title QA. Raw local trace: `private/pacing/base-1.json`. Calibration of the extended probe observed 89 distinct synthetic updates in 1.5 s (median 16.7 ms), one static-canvas hash despite HUD updates, 116.1 ms of a programmed 120 ms silence, and 0.88 s for 1 MB on the 10 Mbps shaped path. These are observer checks, not game results.

## Frozen candidate `d52308f`: failed before Stage 1

`ab01` used isolated relays, the same picker, the integrated `16cd7c3` game and release WASM `8c4cfc75d8d22d8c2d1f714b437b6e3c35aee80dc7aa8ac10bff52cf5d74e0c2`. Baseline `676bda8` completed 916 active ticks in 15.292 s with 300 perceptually distinct images. The candidate failed its first direct run before the active measurement window. On a separately instrumented diagnostic relay it failed again. Capture setup selected the tab, cropped it and opened ingest; the first captured picture never reached the encoder before the host's 15 s deadline. The client saw zero states and sent zero keys. The relay logged 317 ACKs, at most 23/s versus its limit of 100/s. No input admission failure, no candidate Stage 1 FPS, no claim about shaped performance for this revision. No production session involved.
