import struct, zlib
p = r"D:\AI_game\3DMGAME-Fate_Stay_Night.CHS.Green\fate\data.xp3"
d = open(p, "rb").read()
off = 8003827
csize, osize = struct.unpack_from("<QQ", d, off)
print("csize", csize, "osize", osize, "flag byte", hex(d[off+16]))
raw = d[off+17:off+17+csize]
try:
    idx = zlib.decompress(raw)
    print("inflated", len(idx), "(expected", osize, ")")
    print("head:", idx[:80].hex(" "))
    open(r"D:\AI_game\tools\_idx.bin", "wb").write(idx)
except Exception as e:
    print("fail:", e)
    do = zlib.decompressobj()
    out = do.decompress(raw)
    print("partial", len(out))
