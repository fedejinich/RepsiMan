"""Friends' time trials. Each HTTP request uses its own SQLite transaction."""

from contextlib import closing
from pathlib import Path
import re
import sqlite3
import time
import uuid


SCHEMA = Path(__file__).resolve().parents[1] / 'migrations/0001_leaderboard.sql'
ID = re.compile(r'[a-fA-F0-9-]{16,64}')
BOARD = 'level = ? AND route = ? AND ruleset = ?'


class RequestError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def text(fields, key):
    value = fields.get(key)
    return value if isinstance(value, str) else ''


def board(fields):
    level, route, ruleset = (text(fields, key) for key in ('level', 'route', 'ruleset'))
    if (not re.fullmatch(r'[1-4]-[1-3]', level) or route not in ('practice', 'campaign')
            or ruleset not in ('original', 'enhanced', 'assisted')):
        raise RequestError(400, 'Invalid leaderboard.')
    return level, route, ruleset


def player_id(fields):
    player = text(fields, 'playerId')
    if not ID.fullmatch(player):
        raise RequestError(400, 'Invalid player ID.')
    return player


def require_ranked_level(level):
    if level == '1-1':
        raise RequestError(403, 'Scene 1-1 is read-only. Existing times remain visible.')


def start(db, fields):
    settings, player = board(fields), player_id(fields)
    require_ranked_level(settings[0])
    db.execute('BEGIN IMMEDIATE')
    now = time.time_ns() // 1_000_000
    db.execute('DELETE FROM leaderboard_tokens WHERE expires_at < ?', (now,))
    recent, = db.execute('SELECT COUNT(*) FROM leaderboard_tokens WHERE player_id = ? AND issued_at >= ?',
                         (player, now - 60_000)).fetchone()
    if recent >= 12:
        raise RequestError(429, 'Too many run starts. Wait a moment and retry.')
    ticket, expiry = str(uuid.uuid4()), now + 7_200_000
    db.execute('''INSERT INTO leaderboard_tokens (token, player_id, level, route, ruleset, issued_at, expires_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?)''', (ticket, player, *settings, now, expiry))
    return {'token': ticket, 'expiresAt': expiry}


def personal_best(db, settings, player):
    row = db.execute(f'''SELECT ticks, (SELECT 1 + COUNT(*) FROM leaderboard_runs WHERE {BOARD} AND ticks < me.ticks)
                         FROM leaderboard_runs AS me WHERE {BOARD} AND player_id = ?''',
                     (*settings, *settings, player)).fetchone()
    return row or (None, None)


def finish(db, fields):
    player, token = player_id(fields), text(fields, 'token')
    name = ' '.join(re.sub(r'[\x00-\x1f\x7f]', '', text(fields, 'name')).split())[:20]
    ticks, flags = fields.get('ticks'), fields.get('flags', 0)
    build = text(fields, 'build')
    if (not ID.fullmatch(token) or not name or re.search(r'[\ud800-\udfff]', name)
            or type(ticks) is not int or not 60 <= ticks <= 108_000
            or type(flags) is not int or flags not in (0, 2)
            or not re.fullmatch(r'[a-zA-Z0-9._-]{1,40}', build)):
        raise RequestError(400, 'Invalid or paused result.')
    db.execute('BEGIN IMMEDIATE')
    now = time.time_ns() // 1_000_000
    settings = db.execute('''SELECT level, route, ruleset FROM leaderboard_tokens
                             WHERE token = ? AND player_id = ? AND used_at IS NULL AND expires_at >= ?''',
                          (token, player, now)).fetchone()
    if not settings:
        raise RequestError(409, 'This run ticket expired or was already used.')
    require_ranked_level(settings[0])
    if (flags == 2) != (settings[2] == 'assisted'):
        raise RequestError(400, 'The run settings do not match this board.')
    db.execute('UPDATE leaderboard_tokens SET used_at = ? WHERE token = ?', (now, token))
    db.execute('''INSERT INTO leaderboard_runs (player_id, player_name, level, route, ruleset, ticks, flags, build, achieved_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                  ON CONFLICT(level, route, ruleset, player_id) DO UPDATE SET
                    player_name = excluded.player_name, ticks = excluded.ticks, flags = excluded.flags,
                    build = excluded.build, achieved_at = excluded.achieved_at
                  WHERE excluded.ticks < leaderboard_runs.ticks''', (player, name, *settings, ticks, flags, build, now))
    best, rank = personal_best(db, settings, player)
    return {'ok': True, 'rank': rank, 'bestTicks': best}


def standings(db, fields):
    settings = board(fields)
    player = player_id(fields) if 'playerId' in fields else None
    db.execute('BEGIN')
    rows = db.execute(f'''SELECT player_name, ticks, flags FROM leaderboard_runs WHERE {BOARD}
                          ORDER BY ticks, achieved_at, player_id LIMIT 10''', settings)
    entries = [{'name': name, 'ticks': ticks, 'recovered': bool(flags & 4)} for name, ticks, flags in rows]
    best, rank = personal_best(db, settings, player) if player else (None, None)
    return {'entries': entries, 'playerRank': rank, 'playerBest': best}


def initialize(path):
    with closing(sqlite3.connect(path)) as db:
        db.executescript(SCHEMA.read_text())
        db.execute('CREATE INDEX IF NOT EXISTS leaderboard_tokens_expiry ON leaderboard_tokens(expires_at)')


def request(path, action, fields):
    with closing(sqlite3.connect(path)) as db, db:
        return action(db, fields)
