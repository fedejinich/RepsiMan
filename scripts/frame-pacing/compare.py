#!/usr/bin/env python3
"""Run serial alternating A/B trials on two isolated, frozen loopback seats."""
import argparse
import asyncio
import hashlib
import json
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit
from urllib.request import urlopen

from report import summary
from run import measure


def fingerprint(url):
    if urlsplit(url).hostname != '127.0.0.1':
        raise ValueError('Comparison requires isolated loopback seats')
    with urlopen(url.rstrip('/')+'/client.js', timeout=3) as response:
        return hashlib.file_digest(response, 'sha256').hexdigest()


async def compare(args):
    urls = {'A': args.base, 'B': args.candidate}
    if args.base == args.candidate:
        raise ValueError('Expected two different seats')
    pins = {arm: fingerprint(url) for arm, url in urls.items()}
    args.out.mkdir(parents=True, exist_ok=False)
    with (args.out / 'trials.jsonl').open('x', buffering=1) as log:
        for pair in range(1, args.pairs+1):
            for profile in ('direct', 'friend') if pair % 2 else ('friend', 'direct'):
                for arm in ('A', 'B'):
                    url = urls[arm]
                    tag = f'{pair}-{profile}-{arm}'
                    print(tag, flush=True)
                    path = args.out / f'{tag}.json'
                    row = dict(pair=pair, profile=profile, arm=arm, client_sha256=pins[arm])
                    try:
                        if fingerprint(url) != pins[arm]:
                            raise ValueError('Changed client before trial')
                        await measure(SimpleNamespace(url=url, output=path, friend=profile=='friend'))
                        raw = path.read_bytes()
                        data = json.loads(raw)
                        if data['client_sha256'] != pins[arm]:
                            raise ValueError('Changed client during trial')
                        row.update(metrics=summary(data), sha256=hashlib.sha256(raw).hexdigest(), load=data['load'])
                    except Exception as err:
                        row.update(error=str(err))
                        raise
                    finally:
                        print(json.dumps(row, separators=(',', ':')), file=log)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base')
    parser.add_argument('candidate')
    parser.add_argument('out', type=Path)
    parser.add_argument('--pairs', type=int, default=5, choices=range(1, 11))
    asyncio.run(compare(parser.parse_args()))
