import struct, zlib
p = r"D:\AI_game\3DMGAME-Fate_Stay_Night.CHS.Green\fate\data.xp3"
d = open(p, "rb").read()
off = 8003827
csize, osize = struct.unpack_from("<QQ", d, off)
print("csize", csize, "osize", osize)
raw = d[off+16:off+16+csize]
idx = zlib.decompress(raw)
print("inflated", len(idx))
print("head:", idx[:64].hex(" "))
import io
with open(r"D:\AI_game\tools\_idx.bin", "wb") as f:
    f.write(idx)
