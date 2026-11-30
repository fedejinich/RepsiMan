# Private viewer measurements

## Phone presentation

The baseline was `fe02f6f`. Its rebuilt entry bundle matched the installed private game's SHA-256. The comparison used a fresh Chrome guest with Playwright's iPhone 13 profile, a 960×720 host tab, the same private pack, and TURN over TCP on loopback. Neither run used the live room. Screenshots containing game frames stay outside Git.

The baseline capture track initially reported 960×720 before WebRTC attached it. During the race the WebGL drawing buffer was 320×240, the sender-bound track was 360×270, and the guest decoded 360×270. A second baseline run reproduced all three dimensions. Chrome reported a bandwidth limitation on its VP8 sender, with zero time limited by CPU. Exact capture constraints and a larger drawing buffer alone still delivered 360×270. With the resolution preference, software VP8 delivered 960×720 but only 34 decoded frames/s in a two-second sample. The final host prefers H.264 with codec fallback. No bitrate limit or simulation timing changed.

| Two-second race sample, after the unskipped film | Before | Phone presentation |
| --- | ---: | ---: |
| WebGL drawing buffer | 320×240 | 960×720 |
| Capture track during the race | 360×270 | 960×720 |
| Guest decoded dimensions | 360×270 | 960×720 |
| Decoded frames/s | 54 | 56 |
| Dropped video frames | 0 | 0 |
| Received / concealed audio samples | 96,000 / 0 | 96,000 / 0 |

The final run negotiated H.264 via VideoToolbox and stereo Opus. The guest compositor presented only 960×720 frames in the sample: 98 callbacks, with a 50 ms p95 interval. The sender reported no active limitation during the sample, 1.13 seconds previously limited by bandwidth, and zero by CPU. This is a local cadence check, not a speedup claim or a remote bandwidth guarantee.

The phone guest played the complete movie, heard the approach and race, and navigated the menus by touch. It held steering and jump together in both orientations. The host received trusted key transitions, showed the airborne cue, then registered the dodge. Rotating with a direction held or cancelling the touch released the key. The viewer kept its controls outside the 4:3 frame. Only the three viewer resources reached the guest. A separate test pointed the new host at an isolated copy of the older installed preview and confirmed that it refused the seat. No live service or physical iPhone was exercised by these checks.

## Earlier private pilot

The pilot ran the single Babylon edition from `c10a010`. No game code or media changed in that pilot. The launcher reserves `8451`, `8449`, and `18967`. Keep `8452` as the pilot route. Do not use a normal launcher command to cut over the existing service.

## Evidence

- The local end-to-end check watched the unskipped 53.44-second opening. The guest decoded the film audio, approach footsteps, and race Web Audio. Decoded title, film, menu, race, and result frames matched the host tab. Only `/`, `/client.js`, and `/style.css` reached the guest over HTTP.
- In a Chrome touch viewport, the guest held steering and jump together, released jump first, and kept steering. A second guest was refused. After disconnect, a subsequent browser decoded a fresh title in 10.7 seconds. An earlier ten-second reconnect assertion failed: the seat stays occupied while the old Chrome process exits, before the next session can negotiate its stream.
- The operator independently tested the actual `8452` staging route in guest Chrome. They reported decoded opening audio (peak 0.57), menus, the textured race, and a successful right dodge. Both selected candidates were relay candidates. They observed no lost packets and only the three viewer HTTP resources in that run. This was not a physical remote-device test.
- On this Mac, a bind-only probe succeeded on the host's own Tailscale IPv4 address. Starting with an unavailable address (`EADDRNOTAVAIL`) or an occupied media port (`EADDRINUSE`) failed explicitly. Neither test establishes direct peer reachability. Loopback plus the explicit TCP Serve forward avoids relying on direct interface delivery.

## Plain root admission

On loopback, `npm run e2e` opens `/` in a guest browser, plays the game, and navigates away to release the seat. A second browser opens an old fragment URL, sees a clean root and an occupied seat, then retries. `npm test` exercises the production WebSocket admission path with controlled Serve headers and identity lookup responses. Matching untagged identities receive an offer without first sending an application message. Missing, disallowed, tagged, or mismatched identities cannot start the game. A separate loopback WebSocket check used the real local `tailscale whois` with synthetic Serve headers: the matching login received the offer and a mismatched login was denied before launch. The prior staging and shaped results describe media delivery, not a deployment of this admission change.

## Simulated link

One valid direct run and one valid shaped run used the same official release build, private pack, Chrome receiver, and game actions. Both selected relay/relay TURN over TCP. The calibrated profile measured 10.06 Mbps down and 2.00 Mbps up. The final shaped WebRTC RTT was 64 ms. The proxy counted 8,807,160 downstream TURN bytes during the film and 620 upstream WebSocket bytes over the input sequence. Both guests held right and dodged the oncoming car.

| Receiver measurement | Direct | Shaped |
| --- | ---: | ---: |
| Key down to trusted host event, median of 5 | 1.3 ms | 32.2 ms |
| Film compositor callbacks/s, same 20 s (15 fps source) | 14.95 | 15.00 |
| Race compositor callbacks/s, same 3.5 s | 50.3 | 47.7 |
| Distinct sampled race frame hashes, same 3.5 s | 173 | 164 |
| Race callback interval, p95 | 50 ms | 50 ms |
| Concealed audio samples during the film | 0 | 0 |

Both decoded PCM envelopes contained the same 760 ms initial silence. Compared against direct PCM and the local source, there was no additional shaped silence lasting at least 100 ms where both references had signal. This does not rule out shorter glitches. A first shaped run disconnected with the original test proxy. The final trial reused the valid direct measurement and repeated the shaped run after fixing the proxy to deliver bytes in FIFO order.

These are compositor callbacks and sampled pixel hashes, not physical display refreshes or guaranteed gameplay FPS. The key measurement excludes the video return trip. One pair does not establish a comparative performance trend, Wi-Fi behavior, physical-speaker quality, or remote-phone support. Reproduce with `npm run trial:shaped` from `babylon/friends/`.
