"""Verify the patch against a local track 7, without audio or ML dependencies."""

import argparse
from hashlib import sha256
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("patched", type=Path)
    args = parser.parse_args()
    source = args.source.read_bytes()
    patched = args.patched.read_bytes()
    if sha256(source).hexdigest() != "fcc2bbb43914bac5b3dfa79e92baa0a94d21fc57a5d7c4b5b144643cd5a75c4d":
        parser.error("Not the reference track 7")
    if len(patched) != len(source):
        parser.error("Track length changed")
    previous = 0
    for first, last in [(287708, 314168), (688385, 714845), (1021884, 1048344)]:
        start, end = 4 * first, 4 * last
        if source[previous:start] != patched[previous:start]:
            parser.error(f"Audio before frame {first} changed outside a name")
        if source[start:end] == patched[start:end]:
            parser.error(f"Name at frame {first} was not changed")
        previous = end
    if source[previous:] != patched[previous:]:
        parser.error("Audio after the last name changed")
    print("3 edited prefixes; all 1,328,292 stereo frames outside them match the source.")


if __name__ == "__main__":
    main()
