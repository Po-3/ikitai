# アプリのアイコン（日本地図の上に、ハートの入ったピン）を作る。
#   python3 scripts/make-icons.py
# 元の絵は scripts/icon-src.png（240×242。本人が 2026-12-24 に選んだもの）。そのまま引き伸ばすとぼやけるので、
# 輪郭だけを写し取り、3倍の大きさで塗り直してから縮める。
# 画像の部品 Pillow が要る（pip install pillow）。作った PNG は public/ に置いてリポジトリに入れるので、
# アイコンを変えるときだけ動かせばよい（公開のビルドでは動かさない）。
import os
from PIL import Image, ImageChops, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = Image.open(os.path.join(HERE, 'icon-src.png')).convert('RGB')
BOX = (12.0, 13.4, 230.6, 230.0)  # 元の絵の中の、角丸の四角の範囲
W = 1024 * 3
TOP, BOTTOM = (54, 113, 126), (30, 72, 81)  # 背景（上から下へ）
PIN, HEART, LAND = (255, 255, 255), (236, 106, 97), (254, 251, 243)

def sx(x): return (x - BOX[0]) / (BOX[2] - BOX[0]) * W
def sy(y): return (y - BOX[1]) / (BOX[3] - BOX[1]) * W

def trace(gray, soft=0.0032):
    """濃淡の絵から、なめらかな輪郭の形を取り出す"""
    big = gray.resize((W, W), Image.BICUBIC, box=BOX).filter(ImageFilter.GaussianBlur(W * soft))
    return big.point(lambda v: 255 if v >= 128 else 0)

def stretch(ch, lo, hi): return ch.point(lambda v: max(0, min(255, round((v - lo) * 255 / (hi - lo)))))

def parts():
    r, g, _ = SRC.split()
    # 赤の成分は、背景だけが暗い → 載っている物の全部。ハートは、赤が明るくて緑が暗い所
    things = trace(stretch(r, 46, 254))
    heart = trace(ImageChops.multiply(stretch(r, 46, 236), ImageChops.invert(stretch(g, 106, 254))))
    # 角丸の外の白は、載っている物ではないので外す
    inner = Image.new('L', (W, W), 0)
    ImageDraw.Draw(inner).rounded_rectangle([W * .02, W * .02, W * .98, W * .98], radius=W * .2, fill=255)
    things = ImageChops.multiply(things, inner)
    # ピン: 地図と重ならない高さまでは輪郭をそのまま使い、その下は先端まで真っすぐ結ぶ
    cx, cut, tip = sx(106.2), sy(146), (sx(107.0), sy(179.6))
    px = things.load()
    left = right = int(cx)
    while px[left - 1, int(cut)]: left -= 1
    while px[right + 1, int(cut)]: right += 1
    pin = Image.new('L', (W, W), 0)
    head = Image.new('L', (W, W), 0)
    # （下のほうは、右どなりの本州を巻き込まないように狭める）
    ImageDraw.Draw(head).polygon([(sx(54), sy(38)), (sx(158), sy(38)), (sx(158), sy(108)), (sx(136), cut), (sx(54), cut)], fill=255)
    pin.paste(ImageChops.multiply(things, head))
    ImageDraw.Draw(pin).polygon([(left, cut - 2), (right, cut - 2), tip], fill=255)
    land = ImageChops.subtract(things, head)
    # ピンの先の後ろにも地図がつながって見えるように、抜けた所を埋める
    ImageDraw.Draw(land).polygon([(left, sy(165)), (right, sy(163)), tip], fill=255)
    return pin, heart, land

def background():
    g = Image.new('L', (1, 256))
    g.putdata(list(range(256)))
    g = g.resize((W, W), Image.BILINEAR)
    return Image.composite(Image.new('RGB', (W, W), BOTTOM), Image.new('RGB', (W, W), TOP), g).convert('RGBA')

def drawing():
    pin, heart, land = parts()
    lay = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    def fill(color, mask): lay.alpha_composite(Image.composite(Image.new('RGBA', (W, W), color + (255,)), Image.new('RGBA', (W, W), color + (0,)), mask))
    def shadow(mask, blur, alpha):
        m = ImageChops.offset(mask, 0, int(W * .006)).filter(ImageFilter.GaussianBlur(W * blur)).point(lambda v: v * alpha // 255)
        lay.alpha_composite(Image.merge('RGBA', [Image.new('L', (W, W), c) for c in (14, 40, 48)] + [m]))
    shadow(land, .008, 90)
    fill(LAND, land)
    shadow(pin, .014, 95)
    fill(PIN, pin)
    fill(HEART, heart)
    return lay

def compose(bg, lay, scale=1.0):
    """背景はそのまま、絵だけを中央へ縮めて重ねる"""
    if scale != 1.0:
        n = int(W * scale)
        small = lay.resize((n, n), Image.LANCZOS)
        lay = Image.new('RGBA', (W, W), (0, 0, 0, 0))
        lay.paste(small, ((W - n) // 2, (W - n) // 2))
    return Image.alpha_composite(bg, lay)

def rounded(img, ratio=0.22):
    m = Image.new('L', img.size, 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, img.size[0] - 1, img.size[1] - 1], radius=int(img.size[0] * ratio), fill=255)
    img = img.copy()
    img.putalpha(m)
    return img

if __name__ == '__main__':
    out = os.path.join(HERE, '..', 'public')
    bg, lay = background(), drawing()
    full = compose(bg, lay)
    # パソコンのアプリ一覧・ブラウザのタブ: 角を丸く切る
    for name, size in [('icon-192.png', 192), ('icon-512.png', 512)]:
        rounded(full).resize((size, size), Image.LANCZOS).save(os.path.join(out, name), optimize=True)
    # Android: 丸や角丸に切り抜かれるので、絵を内側へ寄せて、地は端まで塗る
    compose(bg, lay, 0.8).convert('RGB').resize((512, 512), Image.LANCZOS).save(os.path.join(out, 'icon-maskable-512.png'), optimize=True)
    # iPhone・iPad: 角は端末が丸めるので、透明なところを作らずに端まで塗る（透明だと黒く出る）
    full.convert('RGB').resize((180, 180), Image.LANCZOS).save(os.path.join(out, 'apple-touch-icon.png'), optimize=True)
    print('wrote icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png')
