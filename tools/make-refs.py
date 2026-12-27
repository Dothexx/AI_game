"""压参考图：官方背景 + 我们自己的原创角色设定图。

原图单张 1.2~5.6MB，转 base64 后整包会到 8MB，出图接口会拒。
统一压到长边 768 的白底 JPEG，单张约 25~120KB。

来源 -> 产物：
  public/assets/fate/bg/*.png          -> public/assets/fate/ref/bg/*.jpg
  public/assets/fate/ref/gen-src/*.png -> public/assets/fate/ref/ch/gen/*.jpg

官方人物立绘故意不在这里处理：它不能当参考图发给商用出图接口（会被版权策略拦），
人物参考一律用 tools/make-character-refs.ts 生成的原创设定图。

用法：
  python tools/make-refs.py
"""

from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "public" / "assets" / "fate"
LONG_EDGE = 768
QUALITY = 82

JOBS = [
    (ASSETS / "bg", ASSETS / "ref" / "bg"),
    (ASSETS / "ref" / "gen-src", ASSETS / "ref" / "ch" / "gen"),
]


def flatten(image: Image.Image) -> Image.Image:
    """透明图压到白底上：JPEG 没有 alpha，直接丢 alpha 会得到黑边。"""
    if image.mode in ("RGBA", "LA") or (image.mode == "P" and "transparency" in image.info):
        rgba = image.convert("RGBA")
        canvas = Image.new("RGB", rgba.size, (255, 255, 255))
        canvas.paste(rgba, mask=rgba.split()[-1])
        return canvas
    return image.convert("RGB")


def shrink(image: Image.Image) -> Image.Image:
    width, height = image.size
    scale = LONG_EDGE / max(width, height)
    if scale >= 1:
        return image
    size = (max(1, round(width * scale)), max(1, round(height * scale)))
    return image.resize(size, Image.LANCZOS)


def main() -> None:
    total = 0
    for source, target in JOBS:
        if not source.is_dir():
            print(f"跳过 {source}（不存在）")
            continue
        target.mkdir(parents=True, exist_ok=True)
        files = sorted(source.glob("*.png"))
        if not files:
            print(f"跳过 {source}（没有 png）")
            continue
        for file in files:
            with Image.open(file) as opened:
                opened.load()
                result = shrink(flatten(opened))
                destination = target / f"{file.stem}.jpg"
                result.save(destination, "JPEG", quality=QUALITY, optimize=True, progressive=True)
                size = destination.stat().st_size
                total += size
                group = target.relative_to(ASSETS)
                print(f"{group.as_posix():16s}/{file.stem:12s} "
                      f"{opened.size[0]}x{opened.size[1]} -> {result.size[0]}x{result.size[1]}  "
                      f"{size / 1024:6.1f} KB")
    print(f"合计 {total / 1024:.1f} KB")


if __name__ == "__main__":
    main()
