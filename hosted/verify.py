#!/usr/bin/env python3
"""Drive a fresh friend browser via the relay. Never touches the disc or posts scores."""
import argparse
import json
from pathlib import Path
from time import monotonic
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

AUDIO_PROBE = '''(() => {
  window.audioProof = {scheduled:0, peak:0};
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function(...args) {
    if (this.buffer?.length > 1 && this.context.state === 'running') {
      const samples = this.buffer.getChannelData(0);
      audioProof.scheduled++;
      for (const v of samples) audioProof.peak = Math.max(audioProof.peak, Math.abs(v));
    }
    return start.apply(this,args);
  };
})()'''


def verify(url, out):
    out.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chrome', args=['--mute-audio'])
        ctx = browser.new_context(viewport={'width': 390, 'height': 844}, has_touch=True)
        ctx.add_init_script(AUDIO_PROBE)
        page = ctx.new_page()
        requests, sent, errors = set(), [], []
        state = {}
        video_frames = 0

        def received(payload):
            nonlocal video_frames
            if isinstance(payload, bytes):
                if payload[0] == 1:
                    assert payload[1:3] == b'\xff\xd8'
                    video_frames += 1
                else:
                    assert payload[0] == 2 and len(payload) == 4101
            else:
                event = json.loads(payload)
                if event['type'] == 'state':
                    state.update(event)
                elif event['type'] == 'error':
                    errors.append(event['message'])

        def opened(socket):
            assert urlsplit(socket.url).path == '/api/hosted/play'
            socket.on('framereceived', received)
            socket.on('framesent', lambda data: sent.append(json.loads(data)))

        ctx.on('request', lambda r: requests.add((r.method, r.url)))
        page.on('websocket', opened)
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(url)
        expect(page.locator('#board-note')).not_to_contain_text('Buscando')
        assert page.get_by_role('heading', name='Tabla de amigos').is_visible()
        assert 'No se pudo' not in page.locator('#board-note').inner_text()
        assert not page.locator('input[type=file]').count()
        page.screenshot(path=out / '01-friend-lobby.png', full_page=True)
        page.locator('#nickname').fill('Rayo de Boedo')
        page.get_by_role('button', name='Jugar').click()
        boot_deadline = monotonic() + 90
        while not state and not errors and monotonic() < boot_deadline:
            page.wait_for_timeout(300)
        if not state:
            raise RuntimeError(f'Host did not start: {errors}, {page.locator("#notice").inner_text()}')
        cdp = ctx.new_cdp_session(page)

        def touch(code):
            target = page.locator(f'[data-key="{code}"]')
            target.scroll_into_view_if_needed()
            rect = target.bounding_box()
            point = {'x': rect['x'] + rect['width']/2, 'y': rect['y'] + rect['height']/2}
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [point]})
            page.wait_for_timeout(350)
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})

        deadline, sampled, i = monotonic() + 330, set(), 0
        while monotonic() < deadline and not errors:
            page.wait_for_timeout(1000)
            i += 1
            if i % 10 == 0:
                print(f'{i=} {state=} {video_frames=}', flush=True)
            if state.get('active') and state.get('level') == '1-1' and state['ticks'] > 240:
                before = state['ticks']
                touch('ArrowRight')
                page.keyboard.down('ArrowLeft')
                page.wait_for_timeout(350)
                page.keyboard.up('ArrowLeft')
                page.wait_for_timeout(700)
                assert state['ticks'] > before
                page.locator('#screen').screenshot(path=out / '04-live-game.png')
                colors = page.locator('#screen').evaluate('''canvas => {
                    const rgba = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
                    const colors = new Set();
                    for (let i = 0; i < rgba.length; i += 68) colors.add(rgba[i] >> 4 | (rgba[i+1] >> 4) << 4 | (rgba[i+2] >> 4) << 8);
                    return colors.size;
                }''')
                assert colors > 30, 'Expected a visible gameplay frame in the friend canvas'
                result = {'browser': browser.version, 'beforeTicks': before, 'after': state.copy(), 'colors': colors,
                          'jpegFrames': video_frames, 'clientAudio': page.evaluate('audioProof'),
                          'clientHttp': sorted(requests), 'controls': sent}
                assert result['clientAudio']['scheduled'] > 0 and result['clientAudio']['peak'] > .01
                assert video_frames > 10 and {'keys': ['ArrowRight']} in sent and {'keys': ['ArrowLeft']} in sent
                for method, remote in requests:
                    assert method == 'GET' and urlsplit(remote).netloc == urlsplit(url).netloc
                    assert urlsplit(remote).path in ('/', '/client.js', '/style.css', '/api/hosted/board', '/api/hosted/play')
                page.locator('#end').click()
                assert page.locator('#lobby').is_visible() and not page.locator('input[type=file]').count()
                (out / 'result.json').write_text(json.dumps(result, indent=2) + '\n')
                print(f'PASS: {out / "result.json"}', flush=True)
                return
            marker = 'title' if state.get('title') else 'menu' if state.get('menu') else ''
            if marker and marker not in sampled and (marker != 'menu' or 'title' in sampled):
                sampled.add(marker)
                page.locator('#screen').screenshot(path=out / f'{marker}.png')
            if state.get('menu'):
                touch('KeyS')
            elif state.get('title') or i % 3 == 0:
                key = 'Enter' if state.get('title') or i % 2 == 0 else 's'
                page.keyboard.down(key)
                page.wait_for_timeout(350)
                page.keyboard.up(key)
        page.screenshot(path=out / 'timeout.png')
        raise RuntimeError(f'No advancing Stage 1 reached: {state}, {errors}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('url')
    parser.add_argument('--out', type=Path, default=Path('private/hosted-e2e'))
    args = parser.parse_args()
    verify(args.url, args.out)
