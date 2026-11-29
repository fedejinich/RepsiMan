#!/usr/bin/env python3
"""Drive Chrome against a loopback build using only the local file picker."""

import argparse
import json
from pathlib import Path
from time import monotonic, strftime

from playwright.sync_api import sync_playwright


STATE = '''() => ({
  ...document.querySelector('.screen').dataset,
  isolated: crossOriginIsolated,
  menu: Boolean(Module._psx_web_pepsiman_is_main_menu?.()),
  vblank: Module._psx_web_perf_vblanks?.(),
  status: document.querySelector('#status').textContent
})'''


def verify(disc, port, out):
    base = f'http://127.0.0.1:{port}/'
    files = sorted(str(f.resolve()) for f in disc.iterdir()
                   if f.suffix.lower() in {'.cue', '.bin'})
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chrome', args=['--mute-audio', '--enable-unsafe-swiftshader'])
        ctx = browser.new_context(viewport={'width': 1280, 'height': 800}, service_workers='block')
        ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith((base, 'blob:', 'data:')) else r.abort())
        page = ctx.new_page()
        page.goto(base)
        page.locator('#disc').set_input_files(files)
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
    parser.add_argument('--port', type=int, default=18762)
    args = parser.parse_args()
    out = Path(__file__).resolve().parents[1] / 'private/evidence' / strftime('%Y%m%d-%H%M%S')
    out.mkdir(parents=True)
    print(f'Evidence: {out}', flush=True)
    verify(args.disc_directory, args.port, out)
    print('PASS: guest clock advanced in Stage 1 Scene 1')
