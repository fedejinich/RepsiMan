#!/usr/bin/env python3
"""Check the public route and seat boundaries on an idle one-seat staging relay."""
import argparse
import asyncio

from aiohttp import ClientSession, WSServerHandshakeError


async def verify(origin):
    play = origin + '/api/hosted/play'
    async with ClientSession() as http:
        for path in ('/capture.js', '/server.py', '/Pepsiman_Recompiled.wasm', '/api/runs/start', '/api/runs'):
            async with http.get(origin + path) as res:
                assert res.status == 404, (path, res.status)
        try:
            await http.ws_connect(play, origin='https://other.invalid')
        except WSServerHandshakeError as e:
            assert e.status == 403
        else:
            raise AssertionError('The relay accepted a different Origin')
        async with http.ws_connect(play, origin=origin) as first:
            async with http.ws_connect(play, origin=origin) as second:
                info = await second.receive_json(timeout=5)
                assert info['type'] == 'error' and 'ocupada' in info['message']
            await first.send_json({'nickname': ' '})
            assert (await first.receive_json(timeout=5))['type'] == 'error'
        async with http.ws_connect(play, origin=origin) as next_seat:
            await next_seat.send_json({'nickname': ''})
            info = await next_seat.receive_json(timeout=5)
            assert info['type'] == 'error' and 'ocupada' not in info['message']
    print('PASS: private routes, origin, single seat, nickname, and release')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('origin')
    asyncio.run(verify(parser.parse_args().origin.rstrip('/')))
