#!/usr/bin/env python3
"""Loopback-only friend landing and bounded game-stream relay."""
import argparse
import asyncio
from collections import deque
from contextlib import suppress
import json
import logging
from pathlib import Path
from time import monotonic
import unicodedata
from urllib.parse import urlsplit
from uuid import UUID, uuid4

from aiohttp import ClientError, ClientSession, ClientTimeout, WSMsgType, web
from playwright.async_api import async_playwright

from game import BOARD, HERE, KEYS, Game, private_files


class BadInput(ValueError):
    pass


def fields(message, key):
    if message.type != WSMsgType.TEXT:
        raise BadInput()
    try:
        value = json.loads(message.data)
    except (ValueError, RecursionError) as exc:
        raise BadInput() from exc
    if not isinstance(value, dict) or set(value) != {key}:
        raise BadInput()
    return value[key]


def nickname(value):
    if (not isinstance(value, str) or not 1 <= len(value.strip()) <= 20 or
            any(unicodedata.category(c).startswith('C') for c in value)):
        raise BadInput()
    return ' '.join(value.split())


def codes(value):
    if (not isinstance(value, list) or len(value) > len(KEYS) or
            any(not isinstance(key, str) or key not in KEYS for key in value)):
        raise BadInput()
    return set(value)


def player_id(request):
    try:
        return str(UUID(request.cookies.get('kusne-player', '')))
    except ValueError:
        return str(uuid4())


class Arcade:
    def __init__(self, config):
        self.origin, self.game_url, self.ranking = config.origin, config.game, config.ranking
        self.files = private_files(config.disc)
        self.seats, self.occupied = config.seats, 0
        self.ranking_origin = config.ranking_origin or self.ranking
        self.rank_confirmed_clears = config.rank_confirmed_clears
        self.starts = deque(maxlen=8)

    async def resources(self, app):
        async with ClientSession(timeout=ClientTimeout(total=4), headers={'Origin': self.ranking_origin}) as self.http:
            yield

    async def board(self, request):
        try:
            async with self.http.get(self.ranking + '/api/leaderboard', params=BOARD, allow_redirects=False) as r:
                r.raise_for_status()
                entries = (await r.json())['entries']
                return web.json_response({'entries': [{'name': e['name'], 'ticks': e['ticks']} for e in entries[:10]],
                                          'acceptingRuns': self.rank_confirmed_clears})
        except (ClientError, TimeoutError, KeyError, ValueError, TypeError):
            raise web.HTTPServiceUnavailable(text='Ranking no disponible')

    async def assets(self, request):
        name = {'/': 'index.html', '/client.js': 'client.js', '/style.css': 'style.css'}[request.path]
        response = web.FileResponse(HERE / name)
        if name == 'index.html':
            response.set_cookie('kusne-player', player_id(request), max_age=31536000, httponly=True,
                                secure=self.origin.startswith('https:'), samesite='Strict')
        return response

    async def play(self, request):
        if request.headers.get('Origin') != self.origin:
            raise web.HTTPForbidden()
        if not web.WebSocketResponse().can_prepare(request).ok:
            raise web.HTTPBadRequest()
        ws = web.WebSocketResponse(max_msg_size=512, compress=False, heartbeat=15, writer_limit=65536)
        if self.occupied >= self.seats:
            await ws.prepare(request)
            await ws.send_json({'type': 'error', 'message': 'La consola está ocupada. Probá en un rato.'})
            await ws.close()
            return ws
        self.occupied += 1
        tasks = []
        try:
            await ws.prepare(request)
            async with asyncio.timeout(8):
                alias = nickname(fields(await ws.receive(), 'nickname'))
            if len(self.starts) == self.starts.maxlen and monotonic() - self.starts[0] < 60:
                await ws.send_json({'type': 'error', 'message': 'Muchas partidas seguidas. Probá en un minuto.'})
                return ws
            self.starts.append(monotonic())
            game = Game(ws, self.http, self.ranking, alias, player_id(request), self.rank_confirmed_clears)

            async def stream():
                async with async_playwright() as p:
                    await game.play(p.chromium, self.game_url, self.files)

            async def inputs():
                recent = deque(maxlen=60)
                last_input = monotonic()
                boot_deadline = last_input + 360
                while True:
                    deadline = max(last_input, game.ready_at) + 180 if game.ready_at else boot_deadline
                    if monotonic() >= deadline:
                        raise TimeoutError()
                    try:
                        async with asyncio.timeout(min(5, deadline - monotonic())):
                            msg = await ws.receive()
                    except TimeoutError:
                        continue
                    if msg.type in (WSMsgType.CLOSE, WSMsgType.CLOSING, WSMsgType.CLOSED, WSMsgType.ERROR):
                        return
                    if len(recent) == recent.maxlen and monotonic() - recent[0] < 1:
                        raise BadInput()
                    last_input = monotonic()
                    recent.append(last_input)
                    await game.keys(codes(fields(msg, 'keys')))

            tasks = [asyncio.create_task(stream()), asyncio.create_task(inputs())]
            async with asyncio.timeout(20 * 60):
                done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
                for task in done:
                    task.result()
        except (BadInput, TimeoutError):
            with suppress(ConnectionError):
                await ws.send_json({'type': 'error', 'message': 'Terminó la sesión. Podés volver a jugar.'})
        except (ConnectionError, BrokenPipeError):
            pass
        except Exception:
            logging.exception('Host game failed')
            with suppress(ConnectionError):
                await ws.send_json({'type': 'error', 'message': 'No se pudo conectar la consola.'})
        finally:
            for task in tasks:
                task.cancel()
            try:
                await asyncio.gather(*tasks, return_exceptions=True)
            finally:
                self.occupied -= 1
            await ws.close()
        return ws


def origin(value, *, loopback=False):
    u = urlsplit(value)
    if (u.scheme not in ('https', 'http') or not u.hostname or u.username or u.password or
            u.path not in ('', '/') or u.query or u.fragment or
            (loopback and (u.scheme != 'http' or u.hostname != '127.0.0.1'))):
        raise argparse.ArgumentTypeError('Expected a fixed origin' + (' on HTTP 127.0.0.1' if loopback else ''))
    return f'{u.scheme}://{u.netloc}'


def application(args):
    arcade = Arcade(args)
    allowed_hosts = {urlsplit(args.origin).netloc, f'127.0.0.1:{args.port}'}

    @web.middleware
    async def known_host(request, handler):
        if request.host not in allowed_hosts:
            raise web.HTTPForbidden()
        return await handler(request)

    app = web.Application(client_max_size=512, middlewares=[known_host])
    app.cleanup_ctx.append(arcade.resources)

    async def headers(request, response):
        response.headers.update({'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'no-referrer', 'Content-Security-Policy':
            "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; "
            "connect-src 'self' " + args.origin.replace('http', 'ws', 1) + "; frame-ancestors 'none'; form-action 'none'; base-uri 'none'"})

    app.on_response_prepare.append(headers)
    for path in ('/', '/client.js', '/style.css'):
        app.router.add_get(path, arcade.assets)
    app.router.add_get('/api/hosted/board', arcade.board)
    app.router.add_get('/api/hosted/play', arcade.play, allow_head=False)
    return app


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=18766)
    parser.add_argument('--origin', type=origin, help='Exact friend-facing origin, including HTTPS proxy port')
    parser.add_argument('--disc', required=True, type=Path, help='Host-only nine-file private picker directory')
    parser.add_argument('--game', default='http://127.0.0.1:18762', type=lambda x: origin(x, loopback=True))
    parser.add_argument('--ranking', default='http://127.0.0.1:18762', type=lambda x: origin(x, loopback=True))
    parser.add_argument('--ranking-origin', type=origin, help='Override when ranking server pins --public-origin')
    parser.add_argument('--rank-confirmed-clears', action='store_true',
                        help='Enable only with a host build verified to distinguish delivery from game over')
    parser.add_argument('--seats', type=int, choices=(1, 2, 3), default=1)
    args = parser.parse_args()
    args.origin = args.origin or f'http://127.0.0.1:{args.port}'
    web.run_app(application(args), host='127.0.0.1', port=args.port, handler_cancellation=True)
