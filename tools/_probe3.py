import struct
p = r"D:\AI_game\3DMGAME-Fate_Stay_Night.CHS.Green\fate\data.xp3"
d = open(p, "rb").read()
off = 8003827
blob = d[off:off+256]
for k in range(0, 256, 16):
    row = blob[k:k+16]
    print("%04x  %-48s %s" % (k, row.hex(" "), "".join(chr(c) if 32 <= c < 127 else "." for c in row)))
print("---- as utf-16le ----")
print(blob.decode("utf-16-le", "replace"))
