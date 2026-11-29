"""Write one self-contained unlit GLB with nearest-filtered PSX colors."""

import io
import json
import struct


def srgb(value):
    return value/12.92 if value <= .04045 else ((value+.055)/1.055)**2.4


def encode(meshes, atlas, motion=None):
    image = atlas.image()
    png = io.BytesIO()
    image.save(png, format='PNG')
    data = bytearray()
    views, accessors, nodes, objects = [], [], [], []

    def view(raw):
        data.extend(bytes(-len(data) % 4))
        views.append({'buffer': 0, 'byteOffset': len(data), 'byteLength': len(raw)})
        data.extend(raw)
        return len(views)-1

    def attribute(rows, kind, shape):
        flat = [v for row in rows for v in row]
        accessor = {'bufferView': view(struct.pack(f'<{len(flat)}{kind}', *flat)),
                    'componentType': 5126 if kind == 'f' else 5125, 'count': len(rows), 'type': shape}
        if kind == 'f':
            accessor.update(min=list(map(min, zip(*rows))), max=list(map(max, zip(*rows))))
        accessors.append(accessor)
        return len(accessors)-1

    def primitive(faces, semi):
        points, colors, tex, indices = [], [], [], []
        for xyz, coords, rgb, _ in faces:
            i = len(points)
            points.extend(xyz)
            colors.extend(rgb)
            tex.extend((u/image.width, v/image.height) for u, v in coords)
            indices.extend((i, i+1, i+2))
            if len(xyz) == 4:
                indices.extend((i+2, i+1, i+3))
        attributes = {'POSITION': attribute(points, 'f', 'VEC3'),
                      'TEXCOORD_0': attribute(tex, 'f', 'VEC2'),
                      'COLOR_0': attribute(colors, 'f', 'VEC3')}
        return {'attributes': attributes, 'indices': attribute([(j,) for j in indices], 'I', 'SCALAR'),
                'material': int(semi)}

    for name, faces, transform in meshes:
        primitives = [primitive(group, semi) for semi in (False, True)
                      if (group := [face for face in faces if face[3] == semi])]
        nodes.append({'name': name, 'mesh': len(objects), **transform})
        objects.append({'name': name, 'primitives': primitives})

    animations = []
    if motion:
        times, tracks = motion
        time = attribute([(t,) for t in times], 'f', 'SCALAR')
        channels, samplers = [], []
        for node, path, rows in tracks:
            channels.append({'sampler': len(samplers), 'target': {'node': node, 'path': path}})
            values = attribute(rows, 'f', 'VEC4' if path == 'rotation' else 'VEC3')
            samplers.append({'input': time, 'output': values, 'interpolation': 'LINEAR'})
        animations.append({'name': 'OpeningTraffic', 'channels': channels, 'samplers': samplers})

    material = {'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}, 'metallicFactor': 0},
                'extensions': {'KHR_materials_unlit': {}}, 'alphaMode': 'MASK', 'doubleSided': True}
    gltf = {'asset': {'version': '2.0'}, 'extensionsUsed': ['KHR_materials_unlit'],
            'scene': 0, 'scenes': [{'nodes': list(range(len(nodes)))}], 'nodes': nodes, 'meshes': objects,
            'materials': [material, {**material, 'alphaMode': 'BLEND'}], 'textures': [{'sampler': 0, 'source': 0}],
            'samplers': [{'magFilter': 9728, 'minFilter': 9728, 'wrapS': 33071, 'wrapT': 33071}],
            'images': [{'mimeType': 'image/png', 'bufferView': view(png.getvalue())}],
            'accessors': accessors, 'bufferViews': views, 'buffers': [{'byteLength': len(data)}]}
    if animations:
        gltf['animations'] = animations
    meta = json.dumps(gltf, separators=(',', ':')).encode()
    meta += b' ' * (-len(meta) % 4)
    data.extend(bytes(-len(data) % 4))
    return (struct.pack('<4s4I', b'glTF', 2, 28+len(meta)+len(data), len(meta), 0x4e4f534a) + meta +
            struct.pack('<I4s', len(data), b'BIN\0') + data)
