# アプリのアイコン（青地に白いピン）を作る。外部の画像や道具を使わず、Python の標準機能だけで PNG を書く。
#   python3 scripts/make-icons.py
import math, struct, zlib, os

BLUE = (10, 104, 205)
WHITE = (255, 255, 255)

def pin_alpha(x, y):
    """ピンの形の内側なら1。座標は 0..1（上が0）。丸い頭と、下へすぼまる先端"""
    cx, cy, r = 0.5, 0.42, 0.2
    d = math.hypot(x - cx, y - cy)
    if d <= r:
        return 0.0 if d <= 0.075 else 1.0  # 真ん中の穴
    tip = 0.8
    if cy < y <= tip:
        # 頭の円に接する2本の線の内側
        t = (y - cy) / (tip - cy)
        half = r * math.sqrt(max(0.0, 1 - ((y - cy) / (tip - cy) * 0.55) ** 2)) * (1 - t) ** 0.85
        return 1.0 if abs(x - cx) <= half else 0.0
    return 0.0

def render(size, scale, rounded):
    ss = 3  # 縁をなめらかにするため、1画素を 3×3 に分けて平均する
    rows = []
    for py in range(size):
        row = bytearray([0])
        for px in range(size):
            acc = 0.0
            inside = 0
            for sy in range(ss):
                for sx in range(ss):
                    u = (px + (sx + 0.5) / ss) / size
                    v = (py + (sy + 0.5) / ss) / size
                    if rounded:
                        rr = 0.22
                        qx, qy = min(u, 1 - u), min(v, 1 - v)
                        if qx < rr and qy < rr and math.hypot(rr - qx, rr - qy) > rr:
                            continue
                    inside += 1
                    acc += pin_alpha((u - 0.5) / scale + 0.5, (v - 0.5) / scale + 0.5 + 0.03)
            n = ss * ss
            a = acc / n
            cov = inside / n
            col = [round(BLUE[i] * (1 - a) + WHITE[i] * a) for i in range(3)] if inside else [0, 0, 0]
            if inside and inside < n:
                a2 = acc / inside
                col = [round(BLUE[i] * (1 - a2) + WHITE[i] * a2) for i in range(3)]
            row += bytes(col + [round(255 * cov)])
        rows.append(bytes(row))
    raw = b''.join(rows)
    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')

out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public')
os.makedirs(out, exist_ok=True)
for name, size, scale, rounded in [('icon-192.png', 192, 1.0, True), ('icon-512.png', 512, 1.0, True), ('icon-maskable-512.png', 512, 0.72, False)]:
    with open(os.path.join(out, name), 'wb') as f:
        f.write(render(size, scale, rounded))
    print('wrote', name)
