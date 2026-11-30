# Private pilot handoff

The pilot runs the single Babylon edition from `c10a010`. No game code or media changed. The launcher reserves `8451`, `8449`, and `18967`. Keep `8452` as the pilot route. Do not use a normal launcher command to cut over the existing service.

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
