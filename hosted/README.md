# Run the friends arcade on loopback

Use a private Mac with Chrome, Python 3.11 or later, the compiled game, and the host's nine-file CUE/BIN picker. Each seat runs a fresh sandboxed Chrome instance. The friend browser receives JPEG frames of the game viewport and mono PCM audio over one WebSocket. It sends held controller keys, never file names or game data.

1. Start the game build and the SQLite friends board on loopback. They can share one `web/serve.py` process. Keep the database and disc directory outside the static root.
2. Install the relay dependencies:

   ```sh
   uv venv /tmp/kusne-host-env
   uv pip install --python /tmp/kusne-host-env/bin/python -r hosted/requirements.txt
   ```

3. Start the friend landing. Pass the local picker directory that contains `Pepsiman (Japan).cue` and tracks 1 through 8.

   ```sh
   /tmp/kusne-host-env/bin/python hosted/server.py \
     --disc "$PRIVATE_PICKER" --port 18766 \
     --game http://127.0.0.1:18762 --ranking http://127.0.0.1:18762
   ```

4. Open `http://127.0.0.1:18766/`. Enter a fantasy nickname and choose **Jugar**. The host loads the disc and enters the normal campaign for you. Watch the title and the opening sequence. Once Stage 1 starts, use the arrow keys or the touch controls to steer. An occupied console declines new sessions. Closing the tab releases the seat.

## Integrate behind a private HTTPS proxy

Set `--origin` to the exact friend-facing origin, including its port. Forward the landing and its WebSocket upgrades to the relay, not to the game server. Do not put the runtime, picker, ranking write API or a generic file server behind that origin. Restrict access at the proxy to the intended friends. No STUN, TURN or separate media port is required. The relay listens only on `127.0.0.1`.

The only public paths are `/`, `/style.css`, `/client.js`, `/api/hosted/board` (read-only Stage 1 campaign times), and `/api/hosted/play` (same-origin WebSocket). Set `--ranking-origin` only if the loopback ranking backend requires a specific `--public-origin` for writes.

The default limit is one seat. `--seats` accepts 1 to 3. Each seat loads an entire disc into memory and encodes the viewport on the host. Boot has a six-minute deadline. Once the first scene starts, a session ends after three minutes without input or twenty minutes total including boot. The service admits at most eight game starts per minute. A disconnected player must start again. The transient host browser does not retain disc handles, saves, or cookies.

## Score safety

**Score writes are off by default.** The unverified upstream game can show a result after game over. Do not enable `--rank-confirmed-clears` until the coordinator verifies the game build distinguishes a genuine delivery from a loss. With writes disabled, friends see the existing ranking and a practice notice. The host neither requests tickets nor submits scores.

With a verified build and writes enabled, the host requests `/api/runs/start` for the observed Stage 1 campaign attempt. It posts `/api/runs` only for an eligible matching run serial and ruleset, using the guest's result ticks and flags. The nickname belongs to that seat and the same browser keeps a player ID in an HTTP-only cookie. The client cannot supply a score, flags, run ticket, origin, path, or command.

## Verify without files on the client

With the game, ranking service, and relay running, leave score writes disabled. Use an isolated board database:

```sh
/tmp/kusne-host-env/bin/python hosted/verify.py http://127.0.0.1:18766/
```

On an idle, single-seat relay, run `hosted/verify_boundary.py` with the same Python and origin to check private route rejection, same-origin WebSocket enforcement, nickname validation, and seat release.

The game driver uses a fresh Chrome context with touch enabled. It clicks **Jugar** and checks that the host reaches Stage 1 without another client input. Then it steers with touch and keyboard and ends the session. Screenshots and the observed requests, controls, audio peak and guest ticks go under ignored `private/hosted-e2e/`. The driver does not select files or seed a leaderboard entry. Browser audio scheduling is checked, not physical speakers or WAN latency.
