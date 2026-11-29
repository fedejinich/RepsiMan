#!/usr/bin/env python3
"""Check the observer against a local tab with known frames and audible silence."""
import asyncio
import json
from contextlib import asynccontextmanager
from pathlib import Path
from statistics import median
from time import monotonic

from aiohttp import web
from playwright.async_api import async_playwright

from link import friend_link

PAGE = '''<canvas id="screen" width="256" height="192"></canvas><span id="hud"></span>
<button id="sound">Sound</button><script>
sound.onclick = () => {
 const a = new AudioContext(); const o=a.createOscillator(); const g=a.createGain();
 o.connect(g).connect(a.destination); o.start(); g.gain.value=.2;
 window.silence=()=>{const t=a.currentTime+.1;g.gain.setValueAtTime(0,t);g.gain.setValueAtTime(.2,t+.12);};
};
const c=document.querySelector('canvas').getContext('2d');
let n=0, phase=0; function paint(t){hud.textContent=++n;
 if(phase){const colors=phase===2?['#070707','#080808']:['white','black']; c.fillStyle=colors[n%2];c.fillRect(0,0,256,192);} requestAnimationFrame(paint);}
requestAnimationFrame(paint);</script>'''


async def main():
    app = web.Application()

    async def fixture(_):
        return web.Response(text=PAGE, content_type='text/html')

    async def payload(_):
        return web.Response(body=bytes(1000000))

    app.add_routes([web.get('/', fixture), web.get('/payload', payload)])
    async with server(app) as url, async_playwright() as p:
        b = await p.chromium.launch(channel='chrome', ignore_default_args=['--mute-audio'], args=['--auto-accept-this-tab-capture'])
        page = await b.new_page(viewport={'width': 850, 'height': 850})
        probe = Path(__file__).with_name('probe.js').read_text()
        await page.add_init_script('(' + probe + ')()')
        await page.goto(url)
        await page.evaluate('pacing.arm()')
        await page.evaluate('pacing.capture()')
        await page.locator('#sound').click()
        await page.wait_for_timeout(500)
        await page.evaluate('pacing.frames=[]; pacing.pcm=[]; silence()')
        await page.wait_for_timeout(650)
        still = await page.evaluate('pacing.frames.map(f=>f[5])')
        audio = await page.evaluate('pacing.pcm')
        assert still and len(set(still)) == 1, 'HUD changes counted as game frames'
        quiet = sum(f[2] for f in audio if f[3] < .0001)
        assert max(f[3] for f in audio) > .01 and 80 <= quiet <= 160, (quiet, audio[:3])
        await page.evaluate('phase=2')
        await page.wait_for_timeout(100)
        await page.evaluate('pacing.frames=[]')
        await page.wait_for_timeout(350)
        noise = await page.evaluate('pacing.frames.map(f=>f[5])')
        assert noise and len(set(noise)) == 1, 'Codec-size noise counted as movement'
        await page.evaluate('pacing.frames=[]; phase=1')
        await page.wait_for_timeout(1500)
        frames = await page.evaluate('pacing.frames')
        unique = [f[1] for i, f in enumerate(frames) if i == 0 or f[5] != frames[i-1][5]]
        dt = median(r-l for l, r in zip(unique, unique[1:]))
        assert len(unique) > 60 and 10 < dt < 22, (len(unique), dt)
        await b.close()
        async with friend_link(url) as (proxy, counters):
            b = await p.chromium.launch(channel='chrome', args=[f'--proxy-server={proxy}', '--proxy-bypass-list=<-loopback>'])
            page = await b.new_page()
            await page.goto(url)
            start = monotonic()
            size = await page.evaluate("async () => (await (await fetch('/payload')).arrayBuffer()).byteLength")
            elapsed = monotonic()-start
            assert size == 1000000 and counters['down'] >= size and .80 <= elapsed < 1.8, (size, counters, elapsed)
            await b.close()
        print(json.dumps(dict(static_hashes=len(set(still)), motion_changes=len(unique), motion_median_ms=round(dt, 1),
                              silent_ms=round(quiet, 1), shaped_1MB_s=round(elapsed, 2))))


@asynccontextmanager
async def server(app):
    runner = web.AppRunner(app)
    await runner.setup()
    try:
        await web.TCPSite(runner, '127.0.0.1', 0).start()
        yield f'http://127.0.0.1:{runner.addresses[0][1]}'
    finally:
        await runner.cleanup()


if __name__ == '__main__':
    asyncio.run(main())
