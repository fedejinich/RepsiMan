"""One disposable host-side game and its output-only media stream."""
import asyncio
import base64
import logging
import struct
from pathlib import Path
from time import monotonic
from urllib.parse import urlsplit

from aiohttp import ClientError

HERE = Path(__file__).resolve().parent
GAME_FILES = {'/', '/index.html', '/Pepsiman_Recompiled.html', '/Pepsiman_Recompiled.js',
              '/Pepsiman_Recompiled.wasm', '/openbios.bin', '/openbios-fastboot.bin',
              '/assets/title-logo-recompiled.png'}
BOARD = {'level': '1-1', 'route': 'campaign', 'ruleset': 'enhanced'}
KEYS = frozenset(('ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', 'KeyS', 'KeyX', 'KeyZ'))
STATE = '''() => {
  const screen = document.querySelector('.screen').dataset;
  const run = leaderboardRuns.get(Number(screen.trialRun));
  const result = visibleRunResult;
  return {
    level: screen.level || '', active: screen.gameplayActive === 'true', ticks: +screen.trialTicks || 0,
    menu: Boolean(Module._psx_web_pepsiman_is_main_menu()), title: screen.titleScreen === 'true',
    vblank: Module._psx_web_perf_vblanks(), track: +screen.cddaTrack || 0,
    trial: Number(screen.trialLevel ?? -1),
    run: run && +screen.trialLevel === 0 ? [run.serial, run.level, run.route, run.ruleset] : null,
    result: result && !document.querySelector('#run-result').hidden ? {
      serial: Module._psx_web_time_trial_result_run_serial(), level: result.level, route: result.route,
      ruleset: result.ruleset, ticks: Module._psx_web_time_trial_result_ticks(),
      flags: Module._psx_web_time_trial_result_flags(), eligible: result.eligible
    } : null
  };
}'''
CROP = '''body * { visibility: hidden !important }
body.running .screen, body.running .screen * { visibility: visible !important }
body.running .screen { position: fixed !important; inset: 0 !important; width: 100vw !important;
height: 100vh !important; border: 0 !important; border-radius: 0 !important; z-index: 9999 !important }
body.running #levels-dialog[open], body.running #levels-dialog[open] * { visibility: visible !important }
body.running #run-result .run-result-board { display: none !important }'''


def private_files(directory):
    names = ['Pepsiman (Japan).cue', *(f'Pepsiman (Japan) (Track {n}).bin' for n in range(1, 9))]
    files = [directory.absolute() / name for name in names]
    if not all(f.is_file() and f.stat().st_size > 0 for f in files):
        raise ValueError('Expected the private CUE and eight tracks in the picker directory')
    return files


class Game:
    def __init__(self, ws, http, ranking, nickname, player, rank_confirmed_clears):
        self.ws, self.http, self.ranking = ws, http, ranking
        self.nickname, self.player = nickname, player
        self.rank_confirmed_clears = rank_confirmed_clears
        self.page = None
        self.ready_at = None
        self.held = set()

    async def keys(self, desired):
        if not self.page:
            return
        for key in sorted(self.held - desired):
            await self.page.keyboard.up(key)
        for key in sorted(desired - self.held):
            await self.page.keyboard.down(key)
        self.held = desired

    async def play(self, chromium, url, files):
        await self.ws.send_json({'type': 'status', 'message': 'Prendiendo la consola…'})
        browser = await chromium.launch(channel='chrome', chromium_sandbox=True, args=[
            '--mute-audio', '--enable-unsafe-swiftshader', '--disable-background-timer-throttling'])
        try:
            ctx = await browser.new_context(viewport={'width': 640, 'height': 480},
                                            service_workers='block', accept_downloads=False)
            source = urlsplit(url)

            async def allow_game_assets(route):
                target = urlsplit(route.request.url)
                if (route.request.method == 'GET' and target.netloc == source.netloc
                        and target.scheme == source.scheme and target.path in GAME_FILES):
                    return await route.continue_()
                await route.abort()

            await ctx.route('**/*', allow_game_assets)
            await ctx.add_init_script('''for (const type of ['keydown', 'keyup']) {
                window.addEventListener(type, e => {
                    if (document.querySelector('#run-result:not([hidden])')) {
                        e.preventDefault(); e.stopImmediatePropagation();
                    }
                }, true);
            }''')
            page = await ctx.new_page()
            await page.goto(url)
            await page.locator('#disc').set_input_files([str(f) for f in files])
            await page.locator('#start').click()
            rate = await page.evaluate((HERE / 'capture.js').read_text())
            await page.locator('#kusneman-prologue button').click()
            await page.wait_for_function("document.querySelector('#status').textContent.startsWith('Running')", timeout=90000)
            crop = CROP
            if not self.rank_confirmed_clears:
                crop += '''body.running #run-result { display:none !important }
                    .screen:has(#run-result:not([hidden]))::after { content:'Terminó la partida';
                    position:absolute; inset:0; display:grid; place-items:center; color:white;
                    font:bold 26px system-ui; background:#101010cc }'''
            await page.add_style_tag(content=crop)
            await page.locator('#canvas').focus()
            cdp = await ctx.new_cdp_session(page)
            await self.ws.send_json({'type': 'status', 'message': 'Cargando el primer reparto…'})
            async with asyncio.TaskGroup() as tasks:
                picture = tasks.create_task(self.video(cdp))
                sound = tasks.create_task(self.audio(page, rate))
                await self.trials(page)
                picture.cancel()
                sound.cancel()
        finally:
            self.page = None
            await browser.close()

    async def video(self, cdp):
        while True:
            frame = await cdp.send('Page.captureScreenshot', {'format': 'jpeg', 'quality': 67,
                                   'captureBeyondViewport': False, 'optimizeForSpeed': True})
            await self.ws.send_bytes(b'\x01' + base64.b64decode(frame['data']))
            await asyncio.sleep(1 / 30)

    async def audio(self, page, rate):
        prefix = struct.pack('<BI', 2, rate)
        while True:
            for chunk in await page.evaluate('drainHostedAudio()'):
                await self.ws.send_bytes(prefix + base64.b64decode(chunk))
            await asyncio.sleep(.035)

    async def trials(self, page):
        run_serial = 0
        ticket = None
        next_pulse = 120
        title_track_seen = False
        pulse_start = True
        while True:
            state = await page.evaluate(STATE)
            run, result = state.pop('run'), state.pop('result')
            vblank, track, trial = state.pop('vblank'), state.pop('track'), state.pop('trial')
            if self.ready_at is None:
                if track == 7 and not title_track_seen:
                    title_track_seen = True
                    next_pulse = vblank + 390  # Keep the first Kusneman title chant.
                if state['active'] and state['level'] == '1-1' and trial == 0:
                    await page.evaluate('Module._psx_web_set_input_override(0xffff, 1)')
                    self.page = page
                    self.ready_at = monotonic()
                    await self.ws.send_json({'type': 'ready'})
                elif trial < 0 and not state['active'] and vblank >= next_pulse:
                    # The same guest callback owns the title animation and the menu.
                    # Start advances the title; Circle selects the campaign. Never steer the run.
                    await page.evaluate('(word) => Module._psx_web_set_input_override(word, 12)',
                                        0xfff7 if pulse_start else 0xdfff)
                    pulse_start = not pulse_start
                    next_pulse = vblank + 65
            await self.ws.send_json({'type': 'state', **state})
            if (self.rank_confirmed_clears and run and run_serial != run[0]
                    and run[1:] == [BOARD['level'], BOARD['route'], BOARD['ruleset']]):
                run_serial, ticket = run[0], None
                try:
                    async with self.http.post(self.ranking + '/api/runs/start',
                                              json={**BOARD, 'playerId': self.player}, allow_redirects=False) as r:
                        r.raise_for_status()
                        ticket = (await r.json())['token']
                except (ClientError, TimeoutError, KeyError, ValueError):
                    logging.warning('Friends board did not issue a run ticket')
            if result and result['serial']:
                message = 'Terminó la partida. No se registró un tiempo en la tabla.'
                if (ticket and run_serial == result['serial'] and result['eligible'] and result['flags'] == 0
                        and result['ticks'] > 0 and all(result[k] == v for k, v in BOARD.items())):
                    try:
                        async with self.http.post(self.ranking + '/api/runs', json={
                                'token': ticket, 'playerId': self.player, 'name': self.nickname,
                                'flags': 0, 'ticks': result['ticks'], 'build': 'kusneman-hosted-v1'},
                                allow_redirects=False) as r:
                            r.raise_for_status()
                            payload = await r.json()
                            if payload.get('ok'):
                                message = '¡Pedido entregado! Tu tiempo ya está en el ranking.'
                    except (ClientError, TimeoutError, ValueError):
                        logging.warning('Friends board did not accept the finished run')
                await self.ws.send_json({'type': 'result', 'message': message})
                return
            await asyncio.sleep(.4)
