# Share the private game with one friend

The host runs the same `http://127.0.0.1:18967/?art=original` page as the local player. The viewer receives the composited Chrome tab and its audio over WebRTC, including the HTML menus, full disc movie, and race effects. The viewer sends game keys and touch positions. It never opens the disc, downloads game assets, or selects a tab. Each seat starts at **Iniciar juego** in a new sandboxed Chrome instance.

## Try it on loopback

1. Keep the [official private preview](../README.md#play) running on port `18967`. Do not forward this port. The host needs Google Chrome, Node 22.18 or newer, and Go 1.24 or newer.
2. From `babylon/friends/`, run:

   ```sh
   npm ci
   npm run build:relay
   npm start
   ```

3. Open the link from the private invitation file in another browser. The launcher prints the file path, not the secret. On macOS, `pbcopy < "/path/printed/by/the/launcher"` copies the link without printing it. Tap **Iniciar juego** or press Enter. If your browser keeps the video muted, select **Activar sonido**. Use the game's own controls. Turn a phone sideways for a larger view.
4. Close the viewer to release the seat. While the seat is occupied, a second viewer cannot watch or control it. Restart the service to invalidate its invitation. Keep the full invite link private.

Local mode uses `127.0.0.1:19177` and `127.0.0.1:19178`, separate from the tailnet staging ports. The launcher does not configure Tailscale, run a tunnel, or start the source game.

## Allow a Tailscale friend

1. On the host, check `tailscale serve status` and `tailscale funnel status`. Choose an unused, tailnet-only HTTPS port. Do not use Funnel. Do not replace an existing handler.
2. Restrict your tailnet grants to the intended players and host. Allow TCP `8452` for HTTPS and TCP `18972` for media. No UDP port range or public STUN or TURN provider is needed.
3. Start the viewer. For the first macOS test, keep **both** services on loopback. The command writes the invitation to an owner-only file outside the checkout. It does not publish a route.

   ```sh
   npm start -- --tailnet --media-via-serve
   ```

   Players need the invitation and an untagged, signed-in Tailscale device with access to the host. You do not have to list their logins. To narrow admission further, add `--friend 'player@example.com'` once per allowed login.

4. When ready to stage with a second device, run each foreground command in its own terminal. The following ports are examples, not evidence that they are free. If either route already exists, do not replace or remove it. Choose unused ports using `--https-port` and `--media-port`, or coordinate with the route owner.

   ```sh
   tailscale serve --https=8452 http://127.0.0.1:18971
   tailscale serve --tcp=18972 tcp://127.0.0.1:18972
   ```

5. Send the link from the private file directly to the intended player. Open the invitation on the second device. Confirm film sound, menu input, and movement in the race. Try a second browser while playing. Disconnect and check that a new viewer gets a fresh title. Only then decide whether to switch an existing link. Stop the foreground Serve commands and launcher with Ctrl-C to end this staging session. Do not reset other Serve routes.

`--port`, `--media-port`, and `--https-port` change the viewer HTTP port, media TCP port, and friend-facing HTTPS port. Match the Serve command and the grants to those settings. The launcher rejects ports `18967`, `8449`, and `8451` for these listeners and routes. A production cutover is a separate operator change, not a staging command. The launcher reads the host DNS name and IPv4 address from Tailscale. Without `--media-via-serve`, the media listener uses the Tailscale IPv4 address directly. A failed bind stops startup. It never falls back to a wildcard or another interface. A successful bind alone does not prove that the macOS Network Extension delivers peer TCP traffic. Do not use the TCP Serve forward in direct mode.

Only official Tailscale Serve may proxy the HTTP listener. [Tailscale Serve](https://github.com/tailscale/tailscale/blob/v1.104.1/ipn/ipnlocal/serve.go) replaces the forwarded client IP, strips incoming identity headers, and supplies a login only for user-owned devices. The viewer checks the HTTPS origin and the invite. Before opening a seat it checks the forwarded IP with local `tailscale whois`, rejects tagged nodes, and matches the returned login to the Serve header. Missing or ambiguous identity fails closed. As with the private game itself, the local host and its processes must be trusted.

The invite secret stays in the URL fragment and is removed from the address bar after loading. Both peers use only the per-seat TURN server. Its relay addresses are virtual sockets inside the process: even someone with the media credential cannot dial the host, LAN, or Internet through it. The credential expires when the seat closes. Only the viewer HTML, JavaScript, and CSS have HTTP routes. Inputs and session negotiation use a same-origin WebSocket. A seat ends after five minutes without input or thirty minutes total.

## Recover an invitation

Copy the full link from the original message. Do not share the address visible after opening it: the viewer removes `#invite=…` from the address bar. Reloading the clean address cannot recover the secret. The viewer lets you paste the original same-room link without reading the clipboard or storing the token. It decodes the fragment once and ignores surrounding spaces, tabs, line endings, and nonbreaking spaces. It does not change case, repair characters, or accept incomplete tokens. If the server rejects a complete token, get the current link from the host. A restart invalidates previously issued links.

## Verify without touching the live preview

Build the official game in `babylon/` with `npm ci && npm run build`. Set `KUSNEMAN_PACK` to its private pack outside the checkout. Then, from `babylon/friends/`:

```sh
npm ci
npm run build:relay
npm test
node qa/invite.mjs
(cd relay && go test -race ./...)
npm run e2e
```

The end-to-end check starts the source on an ephemeral loopback port and the viewer on `19180` with media on `19181`. It does not use the live preview or change any network configuration. It compares decoded viewer frames with the host tab, plays the full movie, measures decoded film and Web Audio, drives the menus and textured race with touch and keyboard, and checks seat admission and release. Set `SAVE_VIEWER_FRAMES=1` to keep screenshots in a new private temporary directory outside the repo. This is a local two-browser check, not a remote-device latency test.

See the [pilot results and limitations](qa/RESULTS.md) for the measured direct, shaped, and staging runs.

To compare decoded media on a slower connection, install `ffmpeg` and run `npm run trial:shaped`. The trial starts a separate ephemeral source and uses loopback ports `19240` through `19246`. It plays the same film directly and through a calibrated TCP proxy that shares a 10 Mbps downlink and a 2 Mbps uplink between TURN and the control socket, with 30 ms added each way. It does not throttle just the web page. It records compositor callbacks, pixel changes, trusted control events, WebRTC counters, and audio energy in a private temporary directory. It does not write PCM or game files. Simulated delay and bandwidth do not reproduce packet loss, Wi-Fi, hardware speakers, Tailscale forwarding, or a physical phone.
