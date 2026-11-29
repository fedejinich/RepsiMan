#!/usr/bin/env python3
"""Serve the threaded WASM build and its same-origin friends leaderboard."""

from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit
import argparse
import json
import os
import re
import shutil
import sqlite3
import ssl
import sys

import leaderboard
from leaderboard import RequestError


PUBLIC_FILES = {
    'index.html', 'Pepsiman_Recompiled.html', 'Pepsiman_Recompiled.js',
    'Pepsiman_Recompiled.worker.js', 'Pepsiman_Recompiled.wasm', 'openbios.bin',
    'openbios-fastboot.bin', 'OPENBIOS-LICENSE.txt', 'manifest.webmanifest', 'sw.js',
    'og.png', 'robots.txt', 'sitemap.xml',
}
PUBLIC_ART = re.compile(r'(?:icons|assets)/[\w-]+\.(?:png|webp|jpg)', re.ASCII)


class WasmHandler(SimpleHTTPRequestHandler):
    timeout = 15

    def end_headers(self):
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
        self.send_header('Cross-Origin-Embedder-Policy', 'require-corp')
        self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
        self.send_header('Permissions-Policy', 'gamepad=(self), cross-origin-isolated=(self), fullscreen=(self)')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        super().end_headers()

    def send_head(self):
        # Both GET and HEAD may serve only package files, never a directory listing or a symlink.
        raw = self.path.partition('?')[0]
        name = raw.removeprefix('/')
        if raw == '/':
            name = 'index.html' if (Path(self.directory) / 'index.html').is_file() else 'Pepsiman_Recompiled.html'
        if name in PUBLIC_FILES or PUBLIC_ART.fullmatch(name):
            file = Path(self.directory) / name
            if file.resolve() == file and file.is_file():
                self.path = '/' + name
                return super().send_head()
        self.send_error(404)
        return None

    def copyfile(self, source, outputfile):
        try:
            shutil.copyfileobj(source, outputfile)
        except (BrokenPipeError, ConnectionResetError, ssl.SSLError):
            pass

    def json_response(self, status, data):
        body = json.dumps(data, separators=(',', ':')).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_fields(self):
        origin = self.server.public_origin or f'{self.server.scheme}://{self.headers.get("Host", "")}'
        if (self.headers.get_all('Origin') != [origin]
                or self.headers.get('Sec-Fetch-Site', 'same-origin') != 'same-origin'):
            raise RequestError(403, 'Same-origin requests only.')
        if 'Transfer-Encoding' in self.headers:
            raise RequestError(400, 'Transfer encoding is not supported.')
        if self.headers.get_content_type() != 'application/json':
            raise RequestError(415, 'Expected a JSON request.')
        lengths = self.headers.get_all('Content-Length', [])
        if len(lengths) != 1 or not re.fullmatch(r'[0-9]{1,10}', lengths[0]):
            raise RequestError(411, 'A content length is required.')
        size = int(lengths[0])
        if size > 16_384:
            raise RequestError(413, 'Request is too large.')
        try:
            body = self.rfile.read(size)
            if len(body) == size:
                fields = json.loads(body.decode('utf-8'))
                if isinstance(fields, dict):
                    return fields
        except (ValueError, RecursionError):
            pass
        raise RequestError(400, 'Expected a JSON object.')

    def api(self):
        path, _, query = self.path.partition('?')
        try:
            if self.command == 'POST' and path in ('/api/runs/start', '/api/runs'):
                fields = self.read_fields()
                starting = path == '/api/runs/start'
                action, status = (leaderboard.start, 201) if starting else (leaderboard.finish, 200)
            elif self.command == 'GET' and path == '/api/leaderboard':
                try:
                    if len(query) > 512:
                        raise ValueError
                    fields = dict(parse_qsl(query, keep_blank_values=True, strict_parsing=True, max_num_fields=4))
                except ValueError:
                    raise RequestError(400, 'Invalid leaderboard query.') from None
                action, status = leaderboard.standings, 200
            elif self.command == 'POST' and path == '/api/recovery':
                raise RequestError(410, 'The recovery window has closed.')
            else:
                raise RequestError(404, 'Not found.')
            self.json_response(status, leaderboard.request(self.server.db_path, action, fields))
        except RequestError as error:
            self.json_response(error.status, {'error': str(error)})
        except sqlite3.Error as error:
            self.log_error('Leaderboard: %s', error)
            self.json_response(503, {'error': 'Leaderboard unavailable.'})

    def do_GET(self):
        if self.path.startswith('/api/'):
            self.api()
        else:
            super().do_GET()

    def do_POST(self):
        self.api()

    def log_request(self, code='-', size='-'):
        self.log_message('"%s %s %s" %s %s', self.command, self.path.partition('?')[0],
                         self.request_version, str(code), str(size))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, default=8080)
    parser.add_argument('--host', default='127.0.0.1')
    parser.add_argument('--dir', type=Path, default=Path(__file__).resolve().parents[1] / 'build-web')
    parser.add_argument('--assets-dir', help=argparse.SUPPRESS)
    parser.add_argument('--token', help=argparse.SUPPRESS)
    parser.add_argument('--cert', help='TLS certificate PEM')
    parser.add_argument('--key', help='TLS private key PEM')
    state = Path(os.environ.get('XDG_STATE_HOME') or Path.home() / '.local/state')
    parser.add_argument('--leaderboard-db', type=Path, default=state / 'kusneman/leaderboard.sqlite3')
    parser.add_argument('--public-origin', help='Exact browser origin when serving behind a reverse proxy')
    args = parser.parse_args()

    if args.assets_dir or args.token:
        print('Disc sharing is disabled. Choose disc files in the browser.', file=sys.stderr)
    if bool(args.cert) != bool(args.key):
        parser.error('--cert and --key must be supplied together')
    if args.public_origin:
        origin = urlsplit(args.public_origin)
        if (origin.scheme not in ('http', 'https') or not origin.hostname or origin.username is not None
                or args.public_origin != f'{origin.scheme}://{origin.netloc}'):
            parser.error('--public-origin must be an HTTP(S) origin without a path')
    root, db = args.dir.resolve(), args.leaderboard_db.expanduser().resolve()
    if db == root or root in db.parents:
        parser.error('the leaderboard database must be outside --dir')
    os.umask(0o077)
    db.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    db.touch(mode=0o600, exist_ok=True)
    db.chmod(0o600)
    leaderboard.initialize(db)

    def handler(*handler_args, **handler_kwargs):
        return WasmHandler(*handler_args, directory=str(root), **handler_kwargs)

    server = ThreadingHTTPServer((args.host, args.port), handler)
    server.db_path = db
    server.public_origin = args.public_origin
    server.scheme = 'https' if args.cert else 'http'
    if args.cert:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(args.cert, args.key)
        server.socket = context.wrap_socket(server.socket, server_side=True)

    display_host = args.host if args.host not in {'0.0.0.0', '::'} else '<this-mac-ip>'
    print(f'Pepsiman Web: {server.scheme}://{display_host}:{server.server_port}/', flush=True)
    server.serve_forever()


if __name__ == '__main__':
    main()
