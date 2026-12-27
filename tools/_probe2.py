import struct, zlib

p = r"D:\AI_game\3DMGAME-Fate_Stay_Night.CHS.Green\fate\data.xp3"
d = open(p, "rb").read()


def vi(buf, i):
    b = buf[i]
    if b & 0x80:
        v = struct.unpack_from("<Q", buf, i)[0]
        return v, i + 8
    return b, i + 1


off, i = vi(d, 11)
print("index offset =", off, "next pos", i)
print("bytes at off:", d[off:off+16].hex(" "))

# hypothesis A: direct zlib from off
try:
    do = zlib.decompressobj()
    idx = do.decompress(d[off:])
    print("A: inflate ok, len =", len(idx), "unused =", len(do.unused_data))
except Exception as e:
    print("A failed:", e)
    idx = None

# hypothesis B: varint trio at off
j = off
flag, j = vi(d, j)
csize, j = vi(d, j)
osize, j = vi(d, j)
print("B: flag=%r csize=%r osize=%r" % (flag, csize, osize))

if idx:
    print("index head:", idx[:48].hex(" "))
    open(r"D:\AI_game\tools\_idx.bin", "wb").write(idx)
