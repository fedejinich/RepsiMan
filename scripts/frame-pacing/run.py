#!/usr/bin/env python3
"""One fresh Chrome seat, one fixed Stage 1 interval. Reject ranked sessions."""
import argparse
import asyncio
import hashlib
import json
import os
from pathlib import Path
from time import monotonic
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from link import friend_link

HERE = Path(__file__).resolve().parent


def run(url, proxy=None):
    with sync_playwright() as p:
        flags = ['--auto-accept-this-tab-capture']
        if proxy:
            flags += [f'--proxy-server={proxy}', '--proxy-bypass-list=<-loopback>']
        browser = p.chromium.launch(channel='chrome', args=flags, ignore_default_args=['--mute-audio'])
        try:
            page = browser.new_page(viewport={'width': 850, 'height': 850}, device_scale_factor=1)
            page.add_init_script('(' + (HERE / 'probe.js').read_text() + ')()')
            errors = []
            page.on('pageerror', lambda err: errors.append(str(err)))
            page.goto(url)
            board, client = page.evaluate('''async () => [await (await fetch('/api/hosted/board')).json(), await (await fetch('/client.js')).text()]''')
            if board.get('acceptingRuns') is not False:
                raise RuntimeError('Not a confirmed practice-only seat')
            page.evaluate('pacing.arm()')
            page.locator('#nickname').fill('Frame probe')
            page.get_by_role('button', name='Jugar').click()
            wait_tick(page, 181, monotonic() + 360, boot=True)
            page.locator('#screen').scroll_into_view_if_needed()
            page.evaluate('pacing.capture()')
            wait_tick(page, 240, monotonic() + 15)
            first = page.evaluate('pacing.states.at(-1)')
            print('Active window', first, flush=True)
            deadline = monotonic() + 40
            for index, target in enumerate(range(35, 845, 65)):
                key = 'KeyX' if index % 2 == 0 else 'KeyI'
                wait_tick(page, first[1] + target, deadline)
                page.keyboard.down(key)
                page.wait_for_timeout(240)
                page.keyboard.up(key)
            wait_tick(page, first[1] + 900, deadline)
            last = page.evaluate('pacing.states.at(-1)')
            data = page.evaluate('JSON.parse(JSON.stringify(pacing))')
            if errors or data['errors'] or not first[1] or last[1] is None:
                raise RuntimeError((errors, data['errors'], first, last))
            data.update(window=[first, last], chrome=browser.version, origin=urlsplit(url).netloc,
                        client_sha256=hashlib.sha256(client.encode()).hexdigest(), load=os.getloadavg())
            data['input_probe'] = 'jump-vs-sham'
            return data
        finally:
            browser.close()


def wait_tick(page, target, deadline, boot=False):
    while monotonic() < deadline:
        tick, errors = page.evaluate('[pacing.states.at(-1)?.[1], pacing.errors]')
        if errors or (not boot and tick is None):
            details = page.evaluate('({events:pacing.events,stateCount:pacing.states.length,last:pacing.states.at(-1),keys:pacing.keys})')
            raise RuntimeError(f'{errors or "Race ended during measurement"}; {details}')
        if tick is not None and tick >= target:
            return
        page.wait_for_timeout(120 if boot else 15)
    raise RuntimeError(f'Timed out waiting for tick {target}')


async def measure(args):
    if args.friend:
        async with friend_link(args.url) as (proxy, counters):
            data = await asyncio.to_thread(run, args.url, proxy)
        if counters['down'] < 100000 or not counters['up']:
            raise RuntimeError('Link did not carry stream traffic')
        data['link'] = dict(profile='60 ms added RTT, 10/2 Mbps per TCP stream', **counters)
    else:
        data = await asyncio.to_thread(run, args.url)
        data['link'] = {'profile': 'direct'}
    args.output.parent.mkdir(exist_ok=True, parents=True)
    args.output.write_text(json.dumps(data, separators=(',', ':')) + '\n')
    print('Saved', args.output, flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('url')
    parser.add_argument('output', type=Path)
    parser.add_argument('--friend', action='store_true', help='Use a bounded TCP link to this origin')
    asyncio.run(measure(parser.parse_args()))
