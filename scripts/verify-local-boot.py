#!/usr/bin/env python3
"""Verify the first scene in a trusted browser build using local disc files."""

import argparse
import json
import re
from pathlib import Path
from time import monotonic, strftime
from urllib.parse import urlsplit


STATE = '''() => ({
  ...document.querySelector('.screen').dataset,
  isolated: crossOriginIsolated,
  menu: Boolean(Module._psx_web_pepsiman_is_main_menu?.()),
  vblank: Module._psx_web_perf_vblanks?.(),
  status: document.querySelector('#status').textContent
})'''


def disc_files(disc):
    files = {f.name: f for f in disc.iterdir() if not f.name.startswith('.') and f.is_file()}
    cues = [f for f in files.values() if f.suffix.lower() == '.cue']
    if len(cues) != 1:
        raise ValueError(f'expected one visible CUE, found {len(cues)}')
    cue, = cues
    records = [line.strip() for line in cue.read_text(encoding='utf-8-sig').splitlines()
               if re.match(r'^\s*(FILE|TRACK)\b', line, re.I)]
    tracks = []
    if len(records) != 16:
        raise ValueError('expected eight FILE/TRACK pairs in the CUE')
    for index in range(8):
        match = re.fullmatch(r'FILE\s+"([^"/\\]+\.bin)"\s+BINARY', records[index * 2], re.I)
        if not match or match[1] not in files:
            raise ValueError(f'missing or invalid local BIN for track {index + 1}')
        track = files[match[1]]
        mode = 'MODE2/2352' if index == 0 else 'AUDIO'
        if records[index * 2 + 1].upper().split() != ['TRACK', f'{index + 1:02}', mode]:
            raise ValueError(f'expected track {index + 1:02} {mode}')
        size = track.stat().st_size
        if not size or size % 2352 or track in tracks:
            raise ValueError(f'empty, truncated, or repeated track: {track.name}')
        tracks.append(track)
    return [cue, *tracks]


def verify(disc, base, out):
    from playwright.sync_api import sync_playwright

    files = disc_files(disc)
    origin = urlsplit(base)
    if not (origin.scheme == 'https' or (origin.scheme == 'http' and
            origin.hostname in ('127.0.0.1', 'localhost', '::1'))):
        raise ValueError('use a trusted HTTPS URL or a loopback HTTP server')
    if not origin.hostname or origin.username or origin.password or origin.query or origin.fragment:
        raise ValueError('use the game page URL without credentials, query parameters, or fragment')
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chrome', args=['--mute-audio', '--enable-unsafe-swiftshader'])
        ctx = browser.new_context(viewport={'width': 1280, 'height': 800}, service_workers='block')
        def route_request(route):
            target = urlsplit(route.request.url)
            if route.request.method in ('GET', 'HEAD') and (target.scheme, target.netloc) == (origin.scheme, origin.netloc):
                return route.continue_()
            return route.abort()

        ctx.route('**/*', route_request)
        page = ctx.new_page()
        page.goto(base)
        page.locator('#disc').set_input_files([str(f.absolute()) for f in files])
        names = page.locator('#disc').evaluate('(e) => Array.from(e.files, f => f.name)')
        if names != [f.name for f in files]:
            raise RuntimeError('browser file selection does not match the CUE manifest')
        (out / 'manifest.json').write_text(json.dumps({'page': page.url, 'files': names}, indent=2) + '\n')
        page.locator('#start').click()
        page.screenshot(path=out / '01-prologue.png')
        page.locator('#kusneman-prologue button').click()
        canvas = page.locator('#canvas')
        canvas.focus()
        deadline = monotonic() + 300
        iteration = 0
        with (out / 'samples.jsonl').open('w') as log:
            while monotonic() < deadline:
                page.wait_for_timeout(1000)
                iteration += 1
                state = page.evaluate(STATE)
                print(json.dumps(state), file=log, flush=True)
                if state.get('level') == '1-1' and state.get('gameplayActive') == 'true':
                    if state.get('trialLevel') == '0' and int(state.get('trialTicks', 0)) >= 400:
                        canvas.screenshot(path=out / '04-level.png')
                        page.keyboard.down('ArrowRight')
                        page.wait_for_timeout(450)
                        page.keyboard.up('ArrowRight')
                        page.wait_for_timeout(450)
                        second = page.evaluate(STATE)
                        if int(second['trialTicks']) <= int(state['trialTicks']):
                            raise RuntimeError('guest level clock did not advance')
                        canvas.screenshot(path=out / '05-level.png')
                        (out / 'result.json').write_text(json.dumps({
                            'browser': browser.version, 'before': state, 'after': second
                        }, indent=2) + '\n')
                        return
                    continue
                if state.get('titleScreen') == 'true' and not (out / '02-title.png').exists():
                    canvas.screenshot(path=out / '02-title.png')
                if state.get('menu'):
                    key = 's'
                elif state.get('titleScreen') == 'true':
                    key = 'Enter'
                elif iteration > 4 and iteration % 3 == 0:
                    key = 'Enter' if iteration % 2 == 0 else 's'
                else:
                    continue
                page.keyboard.down(key)
                page.wait_for_timeout(350)
                page.keyboard.up(key)
        canvas.screenshot(path=out / 'timeout.png')
        (out / 'runtime.log').write_text(page.locator('#log').text_content())
        raise RuntimeError('did not reach an advancing Stage 1 Scene 1; inspect the evidence')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('disc_directory', type=Path)
    address = parser.add_mutually_exclusive_group()
    address.add_argument('--port', type=int, default=18762)
    address.add_argument('--url', help='trusted game page; defaults to the loopback server')
    args = parser.parse_args()
    out = Path(__file__).resolve().parents[1] / 'private/evidence' / strftime('%Y%m%d-%H%M%S')
    out.mkdir(parents=True)
    print(f'Evidence: {out}', flush=True)
    verify(args.disc_directory, args.url or f'http://127.0.0.1:{args.port}/', out)
    print('PASS: guest clock advanced in Stage 1 Scene 1')
