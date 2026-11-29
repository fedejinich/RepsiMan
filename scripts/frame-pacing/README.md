# Stage 1 friend playback measurement

Use the installed Google Chrome and the Python dependencies in `hosted/requirements.txt`. Run from the repository root. Do not enable score writes. Use private, separately launched relays pointing to the same engine and disc. Do not benchmark on an occupied host. The driver only enters via the public practice lobby. It never changes a deployment, requests a score or forces a seat release.

```sh
P=/tmp/kusne-hosted-venv/bin/python
$P scripts/frame-pacing/check.py
$P scripts/frame-pacing/run.py "$ORIGIN" private/pacing/direct.json
$P scripts/frame-pacing/run.py "$ORIGIN" private/pacing/friend.json --friend
$P scripts/frame-pacing/report.py private/pacing/{direct,friend}.json
```

`check.py` uses a local synthetic tab, not the game. A static canvas with a changing HUD must have one image hash. A canvas alternating colors at display refresh must have a median capture interval below 22 ms. A 120 ms silent hole in a test tone must appear in the captured PCM. A 1 MB response through the friend link must take at least 0.8 s.

`run.py` starts a fresh headless Google Chrome tab at 850 x 850, captures its composited video and audio using `getDisplayMedia`, selects its own tab and suppresses local playback. Chrome requests 60 Hz. There is no per-frame screenshot request. Measurements use state messages only to bound the window and read guest time. The script waits for an active `1-1` clock above 240 ticks, then samples about 9 guest seconds. Reject transitions, decreasing ticks or errors. Menus, title, warmup and all other scenes are excluded. This is tab output, not physical display or speaker timing.

- **Video:** Downsample the game rectangle to 128 x 96 and hash the middle playfield, excluding HUD, page controls and letterbox. Count only changes from the previous captured image. Compute nearest-rank p50/95/99 and strict `>100 ms` stalls using capture timestamps. Report the partially observed holds at each window edge separately. Capture can miss updates faster than 60 Hz; JPEG compression or scene noise can count a small pixel change. No packet or decode count enters the calculation.
- **Audio:** Read rendered mono PCM from the captured tab. Count contiguous intervals of at least 20 ms with peak at or below 0.0001, report the longest interval, signal peak, covered duration and missing sample time across timestamp gaps above 5 ms. Silence can be intentional. Scheduled coverage is a separate Web Audio diagnostic when the client uses `AudioBufferSourceNode`. Never substitute it for PCM.
- **Input:** Alternate actual Chrome `KeyX` events with unbound `KeyI` sham events during the same race. Look for an upward shift of the orange courier region by at least five sample pixels in two consecutive distinct images after a stable 250 ms baseline. Measure DOM keydown to first matching frame read. Missing or ambiguous movement is `null`, not zero latency. If shams register, or jumps do not register reliably, do not infer input latency from this detector. The first exploratory trace used horizontal steering instead and is not an input baseline.
- **Guest time:** Convert the observed difference in trial ticks at 60000/1001 Hz; compare to monotonic time between receipt of the same two active state reports. Arrival jitter and ~0.4 s reporting cadence limit the precision of short windows.
- **Friend link:** `--friend` adds 30 ms one way in each direction and serializes bytes at 10 Mbps down / 2 Mbps up on each TCP stream, including the game WebSocket. SOCKS forwards only the named origin; TLS stays end to end. This is a controlled same-machine link, not a second device, Wi-Fi, Tailscale relay, packet loss or cellular jitter. A direct same-machine Tailscale URL is not a WAN measurement either.

For a comparison, freeze both revisions, record engine/disc identity, relay revision, Chrome version and concurrent host activity. For each profile run the two URLs serially in alternating order, at least five valid trials per build. Keep failed attempts and label their reason. Report per-run values plus medians and ranges across runs, not pooled frame percentiles. Never infer an optimization from one run. Raw traces belong under ignored `private/pacing/`; compact findings belong beside this harness.
