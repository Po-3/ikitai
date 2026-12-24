# アプリのアイコン（折りたたんだ地図の上に、ハートの形のピン）を作る。
#   python3 scripts/make-icons.py
# 画像の部品 Pillow が要る（pip install pillow）。作った PNG は public/ に置いてリポジトリに入れるので、
# アイコンを変えるときだけ動かせばよい（公開のビルドでは動かさない）。
import math, os
from PIL import Image, ImageDraw, ImageFilter, ImageChops

S = 1024; SS = 3; W = S * SS  # 3倍の大きさで描いてから縮める（縁をなめらかにする）
def P(v): return v * W        # 0〜1 の座標 → 画素

def gradient(c0, c1):
    """上（c0）から下（c1）へのグラデーション"""
    g = Image.new('L', (2, 2)); g.putdata([0, 0, 255, 255])
    g = g.resize((W, W), Image.BILINEAR, box=(0.5, 0.5, 1.5, 1.5))
    return Image.composite(Image.new('RGB', (W, W), c1), Image.new('RGB', (W, W), c0), g).convert('RGBA')

def blank(): return Image.new('L', (W, W), 0)
def add(lay, color, mask): lay.paste(Image.new('RGBA', (W, W), tuple(color) + (255,)), (0, 0), mask)
def shadow(lay, mask, dy, blur, alpha):
    sh = ImageChops.offset(mask, 0, int(P(dy))).filter(ImageFilter.GaussianBlur(P(blur))).point(lambda v: v * alpha // 255)
    lay.paste(Image.new('RGBA', (W, W), (60, 10, 30, 255)), (0, 0), sh)

def tangent(T, C, r, sign):
    """点 T から、中心 C・半径 r の円へ引いた接線の接点"""
    ux, uy = T[0] - C[0], T[1] - C[1]; d = math.hypot(ux, uy); ux /= d; uy /= d
    phi = sign * math.acos(r / d)
    return (C[0] + r * (ux * math.cos(phi) - uy * math.sin(phi)), C[1] + r * (ux * math.sin(phi) + uy * math.cos(phi)))

def heart_pin(cx, cy, s, tip):
    """ハート（45度に傾けた正方形と2つの円）の下の先を、tip まで伸ばしたピンの形"""
    m = blank(); d = ImageDraw.Draw(m); h = s / math.sqrt(2); r = s / 2
    cl = (cx - h / 2, cy - h / 2); cr = (cx + h / 2, cy - h / 2)
    for c in (cl, cr): d.ellipse([P(c[0] - r), P(c[1] - r), P(c[0] + r), P(c[1] + r)], fill=255)
    d.polygon([(P(cx), P(cy - h)), (P(cx + h), P(cy)), (P(cx), P(cy + h)), (P(cx - h), P(cy))], fill=255)
    T = (cx, tip); tl = tangent(T, cl, r, 1); tr = tangent(T, cr, r, -1)
    d.polygon([(P(x), P(y)) for x, y in (T, tl, cl, cr, tr)], fill=255)
    return m

def ellipse(x, y, rx, ry):
    m = blank(); ImageDraw.Draw(m).ellipse([P(x - rx), P(y - ry), P(x + rx), P(y + ry)], fill=255); return m

def parts():
    """背景と、その上に載せる絵（透明の地に描く）を返す"""
    bg = gradient((70, 205, 175), (22, 148, 140)); lay = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    # 3つ折りの地図（折り目ごとに上下へずれる）
    x = [0.15, 0.385, 0.615, 0.85]; top = [0.36, 0.30, 0.36, 0.30]; bot = [0.82, 0.76, 0.82, 0.76]
    allm = blank(); da = ImageDraw.Draw(allm); polys = []
    for i in range(3):
        poly = [(P(x[i]), P(top[i])), (P(x[i+1]), P(top[i+1])), (P(x[i+1]), P(bot[i+1])), (P(x[i]), P(bot[i]))]
        da.polygon(poly, fill=255); polys.append(poly)
    shadow(lay, allm, 0.02, 0.025, 80)
    for poly, c in zip(polys, [(255, 255, 255), (228, 240, 235), (255, 255, 255)]):
        pm = blank(); ImageDraw.Draw(pm).polygon(poly, fill=255); add(lay, c, pm)
    # ハートのピンと、足もとの影
    pin = ImageChops.subtract(heart_pin(0.5, 0.33, 0.235, 0.64), ellipse(0.5, 0.31, 0.047, 0.047))
    add(lay, (190, 215, 205), ImageChops.multiply(ellipse(0.5, 0.655, 0.07, 0.016), allm))
    shadow(lay, pin, 0.012, 0.014, 95); add(lay, (255, 70, 110), pin)
    return bg, lay

def compose(bg, lay, scale=1.0):
    """背景はそのまま、絵だけを中央へ縮めて重ねる"""
    if scale != 1.0:
        n = int(W * scale); small = lay.resize((n, n), Image.LANCZOS)
        lay = Image.new('RGBA', (W, W), (0, 0, 0, 0)); lay.paste(small, ((W - n) // 2, (W - n) // 2))
    return Image.alpha_composite(bg, lay)

def rounded(img, ratio=0.22):
    m = Image.new('L', img.size, 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, img.size[0] - 1, img.size[1] - 1], radius=int(img.size[0] * ratio), fill=255)
    img = img.copy(); img.putalpha(m); return img

if __name__ == '__main__':
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public')
    bg, lay = parts()
    full = compose(bg, lay)
    # パソコンのアプリ一覧・ブラウザのタブ: 角を丸く切る
    for name, size in [('icon-192.png', 192), ('icon-512.png', 512)]:
        rounded(full).resize((size, size), Image.LANCZOS).save(os.path.join(out, name), optimize=True)
    # Android: 丸や角丸に切り抜かれるので、絵を内側へ寄せて、地は端まで塗る
    compose(bg, lay, 0.8).convert('RGB').resize((512, 512), Image.LANCZOS).save(os.path.join(out, 'icon-maskable-512.png'), optimize=True)
    # iPhone・iPad: 角は端末が丸めるので、透明なところを作らずに端まで塗る（透明だと黒く出る）
    full.convert('RGB').resize((180, 180), Image.LANCZOS).save(os.path.join(out, 'apple-touch-icon.png'), optimize=True)
    print('wrote icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png')
