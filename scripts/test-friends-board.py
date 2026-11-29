#!/usr/bin/env python3
"""Exercise the local leaderboard on loopback. Never accepts a live URL or database."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlencode, urlsplit
import json
import os
import sqlite3
import stat
import subprocess
import sys
import unittest
import uuid

from playwright.sync_api import sync_playwright


SERVER = Path(__file__).resolve().parents[1] / 'web/serve.py'
BOARD = {'level': '1-2', 'route': 'campaign', 'ruleset': 'enhanced'}
QUERY = '/api/leaderboard?' + urlencode(BOARD)
EMPTY = {'entries': [], 'playerRank': None, 'playerBest': None}


@contextmanager
def serve(root, *extra):
    # Keep the documented launch CLI and isolate even its default state path.
    env = dict(os.environ, XDG_STATE_HOME=str(root / 'state'), HOME=str(root))
    with subprocess.Popen([sys.executable, str(SERVER), '--host', '127.0.0.1', '--port', '0',
                           '--dir', str(root / 'www'), *extra], env=env,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True) as process:
        try:
            line = process.stdout.readline()
            if not line.startswith('Pepsiman Web: http://127.0.0.1:'):
                raise AssertionError(f'Server did not start: {line!r}')
            yield line.strip().split()[-1].rstrip('/')
        finally:
            process.terminate()


def http(origin, path, body=None, headers=None, method=None):
    conn = HTTPConnection(urlsplit(origin).netloc, timeout=5)
    try:
        conn.request(method or ('POST' if body is not None else 'GET'), path, body, headers or {})
        reply = conn.getresponse()
        return reply.status, reply.read()
    finally:
        conn.close()


def fetch(page, path, body=None):
    return page.evaluate('''async ([path, body]) => {
      const response = await fetch(path, body === null ? {} : {method: 'POST',
        headers: {'Content-Type':'application/json'}, body: JSON.stringify(body)});
      return [response.status, await response.json()];
    }''', [path, body])


class FriendsBoard(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.www = self.root / 'www'
        self.www.mkdir()
        (self.www / 'index.html').write_text('<title>Local friends</title>')

    def test_two_browsers_and_restart(self):
        with serve(self.root) as origin, sync_playwright() as pw:
            browser = pw.chromium.launch(channel='chrome')
            alice, bob = [browser.new_context().new_page() for _ in range(2)]
            for page in (alice, bob):
                page.goto(origin)
            alice_id, bob_id = [page.evaluate('crypto.randomUUID()') for page in (alice, bob)]
            self.assertEqual(fetch(alice, QUERY), [200, EMPTY])

            def start(page, player):
                status, ticket = fetch(page, '/api/runs/start', dict(BOARD, playerId=player))
                self.assertEqual(status, 201)
                self.assertGreater(ticket['expiresAt'], 0)
                return ticket['token']

            a = dict(playerId=alice_id, name='Alice', build='repsiman-v1', ticks=120, flags=0,
                     token=start(alice, alice_id))
            b = dict(playerId=bob_id, name='Bob', build='repsiman-v1', ticks=90, flags=0,
                     token=start(bob, bob_id))
            self.assertEqual(fetch(alice, '/api/runs', dict(b, playerId=alice_id))[0], 409)
            self.assertEqual(fetch(alice, '/api/runs', a), [200, {'ok': True, 'rank': 1, 'bestTicks': 120}])
            self.assertEqual(fetch(bob, '/api/runs', b), [200, {'ok': True, 'rank': 1, 'bestTicks': 90}])
            self.assertEqual(fetch(bob, '/api/runs', b)[0], 409)
            slower = dict(a, token=start(alice, alice_id), ticks=150)
            self.assertEqual(fetch(alice, '/api/runs', slower), [200, {'ok': True, 'rank': 2, 'bestTicks': 120}])
            ranking = [{'name': 'Bob', 'ticks': 90, 'recovered': False},
                       {'name': 'Alice', 'ticks': 120, 'recovered': False}]
            for page, player, best, rank in [(alice, alice_id, 120, 2), (bob, bob_id, 90, 1)]:
                self.assertEqual(fetch(page, QUERY + '&playerId=' + player),
                                 [200, {'entries': ranking, 'playerBest': best, 'playerRank': rank}])
            self.assertEqual(fetch(alice, QUERY.replace('campaign', 'practice')), [200, EMPTY])
            self.assertEqual(fetch(alice, QUERY.replace('enhanced', 'assisted')), [200, EMPTY])
            self.assertEqual(fetch(alice, QUERY.replace('1-2', '1-3')), [200, EMPTY])
            browser.close()
        with serve(self.root) as restarted:
            status, data = http(restarted, QUERY)
            self.assertEqual((status, json.loads(data)), (200, {'entries': ranking, 'playerRank': None, 'playerBest': None}))
            db = self.root / 'state/kusneman/leaderboard.sqlite3'
            self.assertEqual(stat.S_IMODE(db.stat().st_mode), 0o600)

    def test_scene_one_is_read_only_even_with_an_outstanding_ticket(self):
        db = self.root / 'before-quarantine.sqlite3'
        player, ticket = str(uuid.uuid4()), str(uuid.uuid4())
        scene = dict(BOARD, level='1-1')
        with serve(self.root, '--leaderboard-db', str(db)) as origin:
            with closing(sqlite3.connect(db)) as seed, seed:
                seed.execute('INSERT INTO leaderboard_runs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                             (player, 'Early clear', '1-1', 'campaign', 'enhanced', 900, 0, 'old', 100))
                seed.execute('INSERT INTO leaderboard_tokens VALUES (?, ?, ?, ?, ?, ?, ?, NULL)',
                             (ticket, player, '1-1', 'campaign', 'enhanced', 100, 4_102_444_800_000))
            before = db.read_bytes()
            headers = {'Origin': origin, 'Content-Type': 'application/json'}
            writes = [('/api/runs/start', dict(scene, playerId=player), 403),
                      ('/api/runs', dict(token=ticket, playerId=player, name='Early clear', ticks=120, build='old'), 403),
                      ('/api/recovery', dict(playerId=player, name='Early clear',
                                             entries=[dict(scene, ticks=120, achievedAt=1784874189000)]), 410)]
            for path, body, expected in writes:
                with self.subTest(path=path):
                    self.assertEqual(http(origin, path, json.dumps(body), headers)[0], expected)
                    self.assertEqual(db.read_bytes(), before)
            status, data = http(origin, '/api/leaderboard?' + urlencode(dict(scene, playerId=player)))
            self.assertEqual(status, 200)
            self.assertEqual(json.loads(data), {'entries': [{'name': 'Early clear', 'ticks': 900, 'recovered': False}],
                                                'playerBest': 900, 'playerRank': 1})

    def test_top_ten_ties_and_unlisted_personal_rank(self):
        with serve(self.root) as origin:
            headers = {'Origin': origin, 'Content-Type': 'application/json'}
            for i in range(12):
                player = str(uuid.uuid4())
                status, ticket = http(origin, '/api/runs/start', json.dumps(dict(BOARD, playerId=player)), headers)
                self.assertEqual(status, 201)
                ticks = 100 + max(0, i - 1)
                run = dict(playerId=player, name=f'P{i}', ticks=ticks, build='v1', token=json.loads(ticket)['token'])
                status, result = http(origin, '/api/runs', json.dumps(run), headers)
                self.assertEqual((status, json.loads(result)['rank']), (200, 1 if i < 2 else i + 1))
            status, payload = http(origin, QUERY + '&playerId=' + player)
            self.assertEqual(status, 200)
            data = json.loads(payload)
            self.assertEqual([entry['ticks'] for entry in data['entries']], [100, 100, *range(101, 109)])
            self.assertEqual((data['playerRank'], data['playerBest']), (12, 110))

    def test_only_package_files_are_public(self):
        (self.www / 'openbios.bin').write_bytes(b'public BIOS')
        private = self.root / 'disc.bin'
        private.write_bytes(b'private')
        (self.www / 'openbios-fastboot.bin').symlink_to(private)
        (self.www / 'PEPSIMAN').mkdir()
        (self.www / 'PEPSIMAN/track.bin').write_bytes(b'private')
        (self.www / 'Pepsiman_Recompiled.data').write_bytes(b'private')
        with serve(self.root, '--assets-dir', str(self.www), '--token', 'old') as origin:
            self.assertEqual(http(origin, '/'), (200, b'<title>Local friends</title>'))
            self.assertEqual(http(origin, '/openbios.bin'), (200, b'public BIOS'))
            for path in ['/openbios-fastboot.bin', '/PEPSIMAN/', '/PEPSIMAN/track.bin', '/Pepsiman_Recompiled.data',
                         '/__repsiman_assets__/PEPSIMAN/track.bin?token=old', '/leaderboard.sqlite3']:
                for method in ['GET', 'HEAD']:
                    with self.subTest(path=path, method=method):
                        self.assertEqual(http(origin, path, method=method)[0], 404)
        bad_db = self.www / 'ranking.sqlite3'
        refused = subprocess.run([sys.executable, str(SERVER), '--dir', str(self.www), '--leaderboard-db', str(bad_db)],
                                 capture_output=True, timeout=3)
        self.assertNotEqual(refused.returncode, 0)
        self.assertFalse(bad_db.exists())

    def test_request_limits_and_consumption(self):
        db = self.root / 'state/other.sqlite3'
        public = 'https://games.example'
        with serve(self.root, '--leaderboard-db', str(db), '--public-origin', public) as origin:
            player = str(uuid.uuid4())
            settings = dict(BOARD, playerId=player, ruleset='assisted')
            headers = {'Origin': public, 'Content-Type': 'application/json'}
            path = '/api/runs/start'
            payload = json.dumps(settings)
            for h, body, expected in [({}, payload, 403), (dict(headers, Origin=origin), payload, 403),
                                      (dict(headers, Origin='null'), payload, 403),
                                      ({**headers, 'Sec-Fetch-Site': 'cross-site'}, payload, 403),
                                      ({**headers, 'Content-Type': 'text/plain'}, payload, 415),
                                      (headers, ' ' * 16385, 413), (headers, '{', 400), (headers, '[]', 400),
                                      (headers, json.dumps(dict(settings, level='8-1')), 400)]:
                with self.subTest(expected=expected, header=h):
                    self.assertEqual(http(origin, path, body, h)[0], expected)
            self.assertEqual(http(origin, QUERY + '&playerId=invalid')[0], 400)
            status, ticket = http(origin, path, payload, headers)
            self.assertEqual(status, 201)
            run = dict(token=json.loads(ticket)['token'], playerId=player, name='A', ticks=600, flags=2, build='v1')
            for invalid in [dict(flags=0), dict(flags=3), dict(ticks=True), dict(ticks=108001), dict(ticks=59), dict(name=' ')]:
                self.assertEqual(http(origin, '/api/runs', json.dumps(dict(run, **invalid)), headers)[0], 400)
            with ThreadPoolExecutor(max_workers=2) as pool:
                results = list(pool.map(lambda _: http(origin, '/api/runs', json.dumps(run), headers)[0], range(2)))
            self.assertEqual(sorted(results), [200, 409])
            for _ in range(11):
                self.assertEqual(http(origin, path, payload, headers)[0], 201)
            self.assertEqual(http(origin, path, payload, headers)[0], 429)
            self.assertTrue(db.is_file())


if __name__ == '__main__':
    unittest.main()
