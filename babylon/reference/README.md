# Stage 1-1 original reference

The first car that hits a centered runner is the **oncoming cyan sedan**. The gray van crosses the first intersection well before the runner arrives. The brown car stays parked at the right curb and the centered runner passes it untouched. The cyan sedan comes from the right, turns toward the camera, and meets the runner on the left half of the road. Compare the original against [the replay fixture](first-car.json), not against a static car placed on the centerline.

## Clock and provenance

The native replay used the local Spanish-patched SLPS-01762 disc, PCSX-ReARMed with HLE BIOS, and 320×240 output. The tested core reports 60 Hz. The core only delivered a new video frame every other call in the measured windows. Read RAM after each sampled `retro_run` call; do not use a video callback to date a collision. Frame 1823 is the HUD timer's inferred zero. Frame 1827 shows `0:00:06` and frame 2159 shows `0:05:60`. Convert native frames with `(frame - 1823) / 60` and allow one 30 Hz update for sampling and phase differences. Gameplay motion begins before the scene fade has lifted.

For this disc, source coordinates use +X right, -Y up, and +Z forward. Runner XYZ starts at RAM offset `0x9eec0`. The three car records start at `0xa9008`, with a 72-byte stride. Slots 0, 1, and 2 are the brown car, van, and cyan car. Read signed little-endian 32-bit XYZ at `+0`, `+4`, and `+8`; read signed little-endian 16-bit yaw at `+26`. There are 4096 yaw counts per turn. Yaw 1024 moves toward +X, 3072 toward -X, and 2048 toward -Z. The stage geometry investigation identified the fields. The replay compares their values with movement in the matching frames. Source units have no established real-world scale.

## First encounter

| Native frame | HUD seconds | Observation |
| --- | ---: | --- |
| 1861 | 0.63 | Clear near-spawn view. Runner is already moving along the centerline. Runner XYZ is `(-23940, -9080, -18629)`. |
| 1921 | 1.63 | Gray van crosses left to right in the first intersection, then leaves the road. |
| 2057 | 3.90 | Cyan car begins moving across the next street from the right. This is a RAM event, not the first visible pixel. Side view is clear by frame 2089, near 4.43 s. |
| 2061 | 3.97 | Rear of the stationary brown car is visible at the right curb past the intersection. Its XYZ stays at `(-23728, -9080, -14201)`. |
| 2149 | 5.43 | Clear front approach. Cyan XYZ is `(-24032, -9100, -12471)` with yaw 2083. Its center is 92 units left and 326 units ahead of the runner. |
| 2151 | 5.47 | Last normal neutral sample. Cyan settles at yaw 2048 and advances toward the runner by 15 source units per native frame on average. |
| 2153 | 5.50 | First neutral hit response in RAM. Runner Y goes from -9080 to -9143 and Z reverses by the next sample. The thrown pose is clear at frame 2159. |
| 2195 | 6.20 | Timed Cross and right-only runs have cleared the car and are still running. The neutral runner is still recovering. |

The cyan car has a long, low, flat hood and a thin bright bumper. Small amber corner markers flank rectangular front lamps and a dark grille. The windshield slopes back to a low, flat roof. The angled approach shows both side glass and a dark wheel with a light hub. The brown car shows its rear. The two silhouettes are not interchangeable.

A short Cross at frame 2147 clears the cyan car with centered X. It starts six native ticks before the neutral hit response. The runner returns to the floor at frame 2175 and keeps advancing. The same eight-tick hold also cleared from starts 2141 and 2151. At 2135, the short input cleared the nose but landed on the car; holding Cross for 48 ticks there cleared. Starts 2155 and 2157 were too late at both tested durations. These are sampled timings, not an exhaustive jump window. Holding Right from frame 2123 through 2158 also clears the cyan car. End that comparison at frame 2195. The right-only run hits another obstacle at 2205.

## Movement and camera

- **Forward.** The neutral runner advances at 20.25 source units per native frame, averaged across original 30 Hz updates. The first straight holds X at -23940 and grounded Y at -9080.
- **Jump.** An eight-tick Cross starting at 1929 peaks 105 source units above the floor at 1943 and returns to the floor at 1957. That's about 0.23 s to apex and 0.47 s to ground. Holding 48 ticks peaks at 154 units at frames 1949 and 1951 and returns at 1967, about 0.35 s to apex and 0.63 s to ground. The first visible takeoff pose lags the rising RAM sample by four ticks. The landing pose and dust appear about six ticks after RAM reaches the floor in both cases. An equal Circle pulse does not jump and yields the same tested frames as neutral.
- **Strafe.** A 24-tick Left or Right pulse starting at 1929 moves X by exactly -180 or +180 source units. The step is 15 units per 30 Hz update, with no ramp in this window. The runner holds the new X on release through the last sampled frame, 1983. The camera follows sideways: at frame 1953 the painted centerline at screen y=186 moves from about x=147 in neutral to x=231 on Left and x=65 on Right. The runner's blue-body median stays between x=151 and x=156.
- **Camera.** At frame 1861, the road converges around x=150, y=68, and the grounded runner occupies roughly y=100 to y=207 in the 320×240 view. The camera reacts to jump height. At frame 1951, the nearest painted transverse stripe at x=194 sits at y=98 in neutral, y=129 with a short Cross, and y=140 with held Cross. These are output pixels, not a solved lens, transform, or runner world-to-screen height. Jump pose and camera lag make feet or backpack pixels poor substitutes for physical airtime.

## Reproduce the native measurements

Use a private directory outside every worktree for the core, header, executable, and output. The [courier replay guide](../../mods/kusneman/courier/README.md#replay-the-visual-check) lists the core and header sources. The tested arm64 core SHA-256 is `5a3698c044acc1d39236dddf172330d37420cdf9d871c8f8eff9d98a079c012b`.

Run this from the repository root with `TOOLS` set to the absolute folder holding `libretro.h` and `pcsx_rearmed_libretro.dylib`, and `DISC` set to the absolute local CUE path:

```sh
umask 077
out=$(mktemp -d "${TMPDIR:-/tmp}/kusneman-original.XXXXXX")
cc -std=c11 -Wall -Wextra -Werror -I"$TOOLS" babylon/reference/replay.c \
	"$TOOLS/pcsx_rearmed_libretro.dylib" -o "$out/replay"
(
	cd "$out" || exit
	export DYLD_LIBRARY_PATH="$TOOLS"
	./replay --trace "$DISC" 1805 1819 2250 > neutral.csv
	./replay --trace "$DISC" 1805 1819 2250 cross:2147:2155 > jump.csv
	./replay --trace "$DISC" 1805 1927 1983 cross:1929:1937 > short.csv
	./replay --trace "$DISC" 1805 1927 1983 cross:1929:1977 > held.csv
	./replay --trace "$DISC" 1805 1927 1983 left:1929:1953 > left.csv
	./replay --trace "$DISC" 1805 1927 1983 right:1929:1953 > right.csv
)
printf '%s\n' "$out"
```

Input spans are `[start, endExclusive)`. The second numeric argument after the CUE is the first output frame. Trace mode samples every other call starting there, so 1819 through 2250 returns 216 rows ending at 2249. It does not save audio, video, or raw RAM. Omit `--trace` only in a fresh private directory to review video as untracked PPMs. For example, `1805 2149 2149` with no input saves the clear approach frame. The boot sequence reuses the timed Start and Circle pulses from the courier replay, then stops at 1805 so the boot input cannot interfere with the tests.

For Babylon comparison, anchor zero to when the original HUD timer starts, then resample the fixture inputs to the Babylon simulation clock. Preserve durations and relative order; do not match browser timestamps or use PPM callbacks as the clock. Compare an idle hit, centered jump clear, and right-only clear. Run the short and held open-road jumps separately to measure airtime without a hit animation.

## Isolated browser cross-check

Three independent fresh Chrome 158.0.8127.37 contexts ran the original PlayStation gameplay through the KUSNEMAN! release served at `http://127.0.0.1:18993/`, from `16cd7c3`. Each selected the existing local nine-file courier disc set through the picker. The costume mod changes player assets, not stage geometry or animation streams. Use a fresh context with service workers blocked and allow only loopback GET and HEAD requests to port 18993. Do not use the hosted relay or a live seat. The browser used the default enhanced widescreen and smoothing settings. They are not the original 4:3 projection.

After dismissing the prologue, pulse Start and Circle to enter Stage 1-1. The release exposes `_psx_web_time_trial_active_level()`, `_psx_web_time_trial_active_ticks()`, and `_psx_web_perf_vblanks()`. Sample the game canvas on animation frames when the vblank count changes. Compare no input, an eight-vblank Cross at active tick 85, and a 26-vblank Right at active tick 86. The driver used `_psx_web_set_input_override(0xffff ^ mask, duration)` with masks `0x4000` and `0x20`, respectively, rather than browser key repeat. The same cyan approach was visible at active tick 327 in neutral; jump and Right showed the same camera response and strafe persistence as native. The active trial counter starts via the release's gameplay detector, not the HUD clock. Sampling can skip or repeat displayed frames, so these browser runs corroborate the behaviors, not the native frame boundaries.

Keep all captured pixels, RAM, and full CSVs outside Git. The repository contains the input fixture, measurements, and replay source only.
