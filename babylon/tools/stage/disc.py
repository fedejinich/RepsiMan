"""Read fingerprinted Stage 1 archives from the local Mode 2 Form 1 track."""

import hashlib
import struct

# CDDATA/2 records in the ISO9660 directory of the local Japanese track.
ARCHIVES = {
    '2001': (1957, 212180, '4e367e8051200d18672d7b9989e17e31db9b3877f369cd682abdf969b91d4a1a'),
    '2002': (2061, 171200, 'bd3fe760aebebab1cc6016ff116a84a8631ca9a5c3a249de42e8f7ca1d3bf711'),
    '2003': (2145, 388524, '18deb3882b094132d5e61d9cabae428a1e6b2eb6274da3dc1f3bbaac7fc36252'),
    '2004': (2335, 64388, 'b856c74571deca815450326f6c892d5e8a8bb13b96363bc73bcdca8fe9212b2f'),
    '2005': (2367, 66240, '49154bea3a582fe245c188e059f118a39866bc015178b62c3ded04e896c46aff'),
    '2006': (2400, 69356, '392acc0a3b5c838be75c4b84e6b7c0a814c5b95702de99146694a3379c13d372'),
}


def read_archives(track):
    archives = {}
    for name, (lba, size, sha) in ARCHIVES.items():
        track.seek(lba * 2352)
        data = bytearray()
        for _ in range((size + 2047) // 2048):
            sector = track.read(2352)
            if len(sector) != 2352 or sector[15] != 2 or sector[18] & 0x20:
                raise ValueError(f'Invalid data sector in {name}')
            data.extend(sector[24:2072])
        data = bytes(data[:size])
        if hashlib.sha256(data).hexdigest() != sha:
            raise ValueError(f'Unsupported archive: CDDATA/2/{name}')
        archives[name] = data
    return archives


def geometry(data, start, obj):
    magic, flags, count = struct.unpack_from('<III', data, start)
    if (magic, flags) != (65, 0) or not 0 <= obj < count:
        raise ValueError('Expected a relative-offset TMD object')
    base = start + 12
    vertices, nvert, _, _, packet, polys, scale = struct.unpack_from('<7I', data, base + obj * 28)
    if scale:
        raise ValueError('Unexpected TMD scale')
    p = base + packet
    for _ in range(polys):
        _, size, flag, mode = struct.unpack_from('4B', data, p)
        if flag != 1 or mode & 0xe1 != 0x21:
            raise ValueError(f'Unsupported primitive {flag:#x}/{mode:#x}')
        n = 4 if mode & 8 else 3
        cursor = p + 4
        material = None
        uv = [(0, 0)] * n
        if mode & 4:
            tex = [struct.unpack_from('<BBH', data, cursor + i * 4) for i in range(n)]
            uv = [corner[:2] for corner in tex]
            material = (tex[1][2], tex[0][2])  # GPU texture page and CLUT
            cursor += 4 * n
        ncolor = n if mode & 16 else 1
        colors = [tuple(data[cursor + i*4:cursor + i*4 + 3]) for i in range(ncolor)]
        colors = colors if ncolor == n else colors * n
        cursor += ncolor * 4
        indices = struct.unpack_from(f'<{n}H', data, cursor)
        if max(indices) >= nvert or cursor + (2*n + 3)//4*4 != p + (1 + size)*4:
            raise ValueError('Invalid TMD polygon or vertex index')
        xyz = [struct.unpack_from('<hhh', data, base + vertices + i*8) for i in indices]
        yield xyz, uv, colors, material, bool(mode & 2)
        p += (1 + size)*4
