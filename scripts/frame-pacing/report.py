#!/usr/bin/env python3
"""Summarize real tab capture. Times in ms; missing observations stay missing."""
import argparse
import json
from math import ceil
from pathlib import Path
from statistics import median


def quantile(values, p):
    return round(sorted(values)[ceil(len(values)*p)-1], 1) if values else None


def uncovered(intervals, lo, hi):
    cursor = lo
    gaps = []
    for start, end in sorted(intervals):
        if end <= lo or start >= hi:
            continue
        if start > cursor:
            gaps.append(start-cursor)
        cursor = max(cursor, end)
    if cursor < hi:
        gaps.append(hi-cursor)
    return gaps


def inputs(keys, frames, lo, hi):
    results = {}
    for when, key in keys:
        if not lo <= when < hi:
            continue
        axis = 3 if key.startswith('Arrow') else 4
        direction = 1 if key == 'ArrowRight' else -1
        threshold = 2 if axis == 3 else 5
        before = [f[axis] for f in frames if when-250 <= f[0] < when and f[axis] is not None]
        delay = None
        if len(before) >= 2 and max(before)-min(before) <= 2:
            center = median(before)
            after = [(f[0], f[axis]) for f in frames if when <= f[0] < min(when+600, hi)]
            for (wall, x), (_, following) in zip(after, after[1:]):
                if all(v is not None and direction*(v-center) >= threshold for v in (x, following)):
                    delay = round(wall-when, 1)
                    break
        results.setdefault(key, []).append(delay)
    return results


def summary(data):
    (lo, first), (hi, last) = data['window']
    states = [t for wall, t in data['states'] if lo <= wall <= hi]
    if not states or any(t is None for t in states) or states != sorted(states) or last <= first:
        raise ValueError('Not a continuous active race')
    frames = [f for f in data['frames'] if lo <= f[0] <= hi]
    image = 5 if frames and len(frames[0]) > 5 else 2
    distinct = [f for i, f in enumerate(frames) if i == 0 or f[image] != frames[i-1][image]]
    intervals = [right[1]-left[1] for left, right in zip(distinct, distinct[1:])]
    if len(intervals) < 2:
        raise ValueError('No moving imagery')
    edge = [distinct[0][0]-lo, hi-distinct[-1][0]]
    gaps = uncovered(data['audio'], lo, hi)
    pcm = [p for p in data.get('pcm', []) if lo <= p[0] <= hi]
    quiet = []
    for i, (_, stamp, duration, peak) in enumerate(pcm):
        if peak <= .0001:
            if not i or pcm[i-1][3] > .0001 or stamp-pcm[i-1][1]-pcm[i-1][2] > 1:
                quiet.append(0)
            quiet[-1] += duration
    pcm_holes = [max(0, b[1]-a[1]-a[2]) for a, b in zip(pcm, pcm[1:])]
    wall_ms = hi-lo
    guest_ms = (last-first)*1001/60
    wire = data.get('bytesAtTick', {})
    mbps = (wire[str(last)]-wire[str(first)])*.008/wall_ms if str(first) in wire else None
    return dict(chrome=data['chrome'], profile=data.get('link', {}).get('profile', 'direct'),
                ticks=[first, last], media_mbps=round(mbps, 2) if mbps is not None else None, wall_s=round(wall_ms/1000, 3), guest_s=round(guest_ms/1000, 3),
                guest_wall_ratio=round(guest_ms/wall_ms, 3), distinct=len(distinct),
                window_fps=round(len(distinct)*1000/wall_ms, 2),
                hash_distinct=sum(i == 0 or f[2] != frames[i-1][2] for i, f in enumerate(frames)),
                fps=round(len(intervals)*1000/(distinct[-1][1]-distinct[0][1]), 2),
                p50_ms=quantile(intervals, .5), p95_ms=quantile(intervals, .95), p99_ms=quantile(intervals, .99),
                stalls_gt100=sum(dt > 100 for dt in intervals), max_interval_ms=round(max(intervals), 1),
                edge_holds_ms=[round(dt, 1) for dt in edge], stalls_including_edges=sum(dt > 100 for dt in intervals+edge),
                scheduled_gap_ms=round(sum(gaps), 1) if data['audio'] else None,
                pcm_seconds=round(sum(p[2] for p in pcm)/1000, 3) if pcm else None,
                pcm_peak=round(max(p[3] for p in pcm), 4) if pcm else None,
                pcm_quiet_ge20=sum(ms >= 20 for ms in quiet) if pcm else None,
                pcm_quiet_total_ms=round(sum(ms for ms in quiet if ms >= 20), 1) if pcm else None,
                pcm_missing_gt5_ms=round(sum(ms for ms in pcm_holes if ms > 5), 1) if pcm else None,
                pcm_max_quiet_ms=round(max(quiet, default=0), 1) if pcm else None,
                key_to_sprite_shift_ms=inputs(data['keys'], distinct, lo, hi))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('traces', nargs='+', type=Path)
    for path in parser.parse_args().traces:
        print(json.dumps({'trace': path.name, **summary(json.loads(path.read_text()))}))
