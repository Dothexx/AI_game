import struct, zlib, sys
p = r"D:\AI_game\3DMGAME-Fate_Stay_Night.CHS.Green\fate\data.xp3"
d = open(p, "rb").read()
print("file size", len(d))
print("first 32 bytes:", d[:32].hex(" "))
# after 11-byte magic
b = d[11]
print("byte@11 =", hex(b))
if b & 0x80:
    off = struct.unpack_from("<Q", d, 12)[0]
    hdr = 20
else:
    off = b
    hdr = 12
print("index offset =", off, "hdr len", hdr)
print("bytes at index:", d[off:off+32].hex(" "))
q = d[off:]
i = 0
def vi(buf, i):
    b = buf[i]; i += 1
    if b & 0x80:
        v = struct.unpack_from("<Q", buf, i)[0]; i += 8
    else:
        v = b
    return v, i
flag, i = vi(q, i); print("flag", flag)
csize, i = vi(q, i); print("csize", csize)
osize, i = vi(q, i); print("osize", osize)
raw = q[i:i+csize]
idx = zlib.decompress(raw) if csize != osize else raw
print("index len", len(idx))
print("index head:", idx[:64].hex(" "))
open(r"D:\AI_game\tools\_idx.bin", "wb").write(idx)
