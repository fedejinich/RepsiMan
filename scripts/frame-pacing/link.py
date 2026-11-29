"""Loopback-only SOCKS link to ONE named relay. Delays TCP bytes, including WSS."""
import asyncio
import socket
import struct
from contextlib import asynccontextmanager, suppress
from urllib.parse import urlsplit


async def pipe(src, dst, delay, bytes_per_second, counters, direction):
    clock = asyncio.get_running_loop().time
    queue = asyncio.Queue(maxsize=32)

    async def receive():
        due = 0
        while data := await src.read(8192):
            due = max(clock() + delay, due) + len(data) / bytes_per_second
            await queue.put((due, data))
        await queue.put((0, b''))

    async with asyncio.TaskGroup() as tasks:
        tasks.create_task(receive())
        while True:
            due, data = await queue.get()
            if not data:
                break
            await asyncio.sleep(max(0, due-clock()))
            dst.write(data)
            await dst.drain()
            counters[direction] += len(data)


@asynccontextmanager
async def friend_link(url):
    target = urlsplit(url)
    addr = target.hostname, target.port or (443 if target.scheme == 'https' else 80)
    counters = dict(up=0, down=0, connections=0)

    async def connect(src, guest):
        host = None
        try:
            version, n = await src.readexactly(2)
            methods = await src.readexactly(n)
            if version != 5 or 0 not in methods:
                return
            guest.write(b'\x05\x00')
            version, cmd, _, kind = await src.readexactly(4)
            if version != 5 or cmd != 1:
                return
            if kind == 3:
                name = (await src.readexactly((await src.readexactly(1))[0])).decode('ascii')
            elif kind == 1:
                name = socket.inet_ntoa(await src.readexactly(4))
            else:
                return
            port = struct.unpack('!H', await src.readexactly(2))[0]
            if (name, port) != addr:
                return
            peer, host = await asyncio.open_connection(*addr)
            guest.write(b'\x05\x00\x00\x01' + bytes(6))
            counters['connections'] += 1
            tasks = [asyncio.create_task(pipe(src, host, .030, 250000, counters, 'up')),
                     asyncio.create_task(pipe(peer, guest, .030, 1250000, counters, 'down'))]
            try:
                await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            finally:
                for task in tasks:
                    task.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)
        except (asyncio.IncompleteReadError, ConnectionError):
            pass
        finally:
            for writer in [guest, host]:
                if writer:
                    writer.close()
                    with suppress(ConnectionError):
                        await writer.wait_closed()

    async with await asyncio.start_server(connect, '127.0.0.1', 0) as server:
        yield f'socks5://127.0.0.1:{server.sockets[0].getsockname()[1]}', counters
