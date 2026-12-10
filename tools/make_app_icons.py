"""生成工作台应用图标（和 favicon.svg 同一设计：紫色圆角底 + 四个白色方格）。

输出到 icons/：app-192.png、app-512.png（圆角，常规图标）、app-maskable-512.png（满底，供系统裁切）、app.ico（桌面快捷方式用）。
改了设计后重新运行：python tools/make_app_icons.py
"""
import os

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "icons")
BG = (79, 70, 229, 255)  # #4f46e5
FG = (255, 255, 255, 255)
SS = 4  # 超采样，边缘更平滑


def draw_icon(size, maskable=False):
    big = size * SS
    img = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if maskable:
        d.rectangle([0, 0, big, big], fill=BG)
        glyph = big * 0.5  # 系统会把边缘裁成圆形或圆角，图案放在中间安全区
    else:
        d.rounded_rectangle([0, 0, big - 1, big - 1], radius=big * 8 / 32, fill=BG)
        glyph = big * 0.6
    # favicon.svg：24 单位的格子图，四个 7×7 方格，线宽 2.6
    unit = glyph / 24
    origin = (big - glyph) / 2
    stroke = max(1, round(2.6 * unit))
    half = stroke / 2  # SVG 的描边压在路径中线上；PIL 往里画，所以外扩半个线宽
    for x, y in ((3, 3), (14, 3), (14, 14), (3, 14)):
        box = [origin + x * unit - half, origin + y * unit - half,
               origin + (x + 7) * unit + half, origin + (y + 7) * unit + half]
        d.rounded_rectangle(box, radius=1.5 * unit + half, outline=FG, width=stroke)
    return img.resize((size, size), Image.LANCZOS)


def main():
    os.makedirs(OUT, exist_ok=True)
    for size in (192, 512):
        draw_icon(size).save(os.path.join(OUT, f"app-{size}.png"))
    draw_icon(512, maskable=True).save(os.path.join(OUT, "app-maskable-512.png"))
    draw_icon(256).save(os.path.join(OUT, "app.ico"), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    print("ok", OUT)


if __name__ == "__main__":
    main()
