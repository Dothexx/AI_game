#!/usr/bin/env python3
"""Minimal KiriKiri XP3 archive reader: list entries and extract files."""
import sys, os, struct, zlib

MAGIC = b"XP3\r\n \n\x1a\x8bg\x01"


class R:
    def __init__(self, d, p=0):
        self.d = d
        self.p = p

    def eof(self):
        return self.p >= len(self.d)

    def vi(self):
        b = self.d[self.p]
        self.p += 1
        if b & 0x80:
            v = struct.unpack_from("<Q", self.d, self.p)[0]
            self.p += 8
            return v
        return b

    def take(self, n):
        s = self.d[self.p:self.p + n]
        self.p += n
        return s


def load_index(path):
    with open(path, "rb") as f:
        magic = f.read(11)
        if magic != MAGIC:
            raise ValueError("not XP3: %r" % magic)
        r = R(f.read())
        off = r.vi()
        f.seek(off)
        blk = f.read()
        q = R(blk)
        flag = q.vi()
        csize = q.vi()
        osize = q.vi()
        raw = q.take(csize)
        idx = zlib.decompress(raw) if csize != osize else raw
    return idx


def parse_index(idx):
    r = R(idx)
    out = []
    while not r.eof():
        try:
            ctype = r.vi()
        except Exception:
            break
        if ctype != 0:
            break
        csize = r.vi()
        payload = r.take(csize)
        s = R(payload)
        name = None
        fsize = None
        segs = []
        while not s.eof():
            st = s.vi()
            ss = s.vi()
            sub = R(s.take(ss))
            if st == 0:            # info
                flags = sub.vi()
                fsize = sub.vi()
                if flags & 1:
                    n = sub.vi()   # character count
                    name = sub.take(n * 2).decode("utf-16-le", "replace")
            elif st == 1:          # segments
                cnt = sub.vi()
                for _ in range(cnt):
                    o = sub.vi()
                    osz = sub.vi()
                    ssz = sub.vi()
                    segs.append((o, osz, ssz))
            # st == 2: adler32, ignore
        out.append({"name": name, "size": fsize, "segs": segs})
    return out


def extract(path, entry):
    with open(path, "rb") as f:
        buf = b""
        for (o, osz, ssz) in entry["segs"]:
            f.seek(o)
            raw = f.read(ssz)
            buf += zlib.decompress(raw) if ssz != osz else raw
    return buf


def main():
    path = sys.argv[1]
    mode = sys.argv[2] if len(sys.argv) > 2 else "list"
    idx = load_index(path)
    ents = parse_index(idx)
    if mode == "list":
        print("entries:", len(ents))
        for e in ents:
            print("%10s  %s" % (e["size"], e["name"]))
    elif mode == "dump":
        open(sys.argv[3], "wb").write(idx)
        print("index written,", len(idx), "bytes; entries:", len(ents))
    elif mode == "get":
        want = sys.argv[3]
        outdir = sys.argv[4] if len(sys.argv) > 4 else "."
        for e in ents:
            if e["name"] and e["name"].replace("\\", "/").lower() == want.replace("\\", "/").lower():
                data = extract(path, e)
                dst = os.path.join(outdir, os.path.basename(want))
                os.makedirs(os.path.dirname(dst) or ".", exist_ok=True)
                open(dst, "wb").write(data)
                print("extracted", e["name"], len(data), "->", dst)
                return
        print("not found:", want)


if __name__ == "__main__":
    main()
