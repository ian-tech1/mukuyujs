"""All-occasion Mukuyu holiday email banners, final4 format.

Adapted from make_banner_final4.py (Ian-approved Boxing Day banner):
full-bleed school+learners photo, coloured extra-bold wishes ON the photo,
school name, motto, website link on photo, occasion motif, dark gradient
top, faces clear. Output 1200x675 JPEG q~78, each <250KB.
Boxing Day is a resized copy of the approved final4.
"""
from PIL import Image, ImageDraw, ImageFont, ImageEnhance, ImageFilter
import math, os, random

SRC = "/home/hatch/workspace/user/files/1006555880_1_4axr.jpg"
FINAL4 = "/home/hatch/workspace/your_files/mukuyu-boxing-day-email-banner-final4.jpg"
OUTDIR = "/home/hatch/workspace/mukuyu-work/master-web/public/holiday-banners"
CONTACT = "/home/hatch/workspace/your_files/mukuyu-all-banners-contact-sheet.jpg"
SERIF_I = "/usr/share/fonts/truetype/liberation/LiberationSerif-BoldItalic.ttf"
SANS_B = "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"
LINK = "mukuyujs.schoolportal.eu.cc"
W, H = 1200, 675

GOLD = (255, 205, 64); RED = (255, 77, 77); MINT = (64, 224, 160)
CORAL = (255, 140, 90); WHITE = (255, 255, 255); CREAM = (255, 243, 205)
SKY = (110, 200, 255); PINK = (255, 130, 190); LILAC = (205, 160, 255)
YELLOW = (255, 235, 120); TEAL = (80, 230, 220)

# theme: grad_left, grad_right, vignette_left, vignette_right, headline colours, garland/confetti colours
THEMES = {
    "festive":  ((8,44,28),(92,18,30),(20,110,60),(140,20,40),
                 [GOLD, RED, MINT, SKY, CORAL], [RED, GOLD, MINT, SKY, CORAL]),
    "newyear":  ((10,16,70),(70,14,90),(30,40,150),(120,20,110),
                 [GOLD, SKY, PINK, MINT, YELLOW], [GOLD, SKY, PINK, MINT, YELLOW]),
    "kenya":    ((8,40,24),(80,10,16),(16,100,54),(150,22,34),
                 [GOLD, RED, MINT, WHITE, YELLOW], [RED, GOLD, MINT, WHITE, CORAL]),
    "valentine":((90,10,44),(120,16,30),(170,30,90),(150,20,50),
                 [PINK, RED, GOLD, CREAM, CORAL], [PINK, RED, GOLD, CREAM, CORAL]),
    "purple":   ((52,16,92),(96,20,70),(110,50,180),(170,40,120),
                 [LILAC, PINK, GOLD, MINT, CREAM], [LILAC, PINK, GOLD, MINT, SKY]),
    "mothers":  ((96,24,54),(110,36,20),(190,70,120),(200,100,60),
                 [PINK, CORAL, GOLD, CREAM, MINT], [PINK, CORAL, GOLD, CREAM, MINT]),
    "fathers":  ((10,30,80),(16,60,90),(30,70,160),(20,110,130),
                 [SKY, GOLD, MINT, CREAM, CORAL], [SKY, GOLD, MINT, CREAM, CORAL]),
    "teachers": ((8,60,66),(92,44,10),(16,130,130),(180,110,30),
                 [TEAL, GOLD, CORAL, MINT, CREAM], [TEAL, GOLD, CORAL, MINT, SKY]),
    "african":  ((70,16,10),(8,52,28),(170,60,24),(20,120,60),
                 [GOLD, CORAL, MINT, SKY, YELLOW], [GOLD, CORAL, MINT, SKY, RED]),
    "mazingira":((6,54,30),(8,64,80),(20,140,70),(20,130,150),
                 [MINT, GOLD, SKY, YELLOW, TEAL], [MINT, GOLD, SKY, YELLOW, TEAL]),
    "eid":      ((6,52,56),(10,26,76),(14,120,110),(24,60,150),
                 [GOLD, MINT, CREAM, TEAL, YELLOW], [GOLD, MINT, CREAM, TEAL, YELLOW]),
    "ramadan":  ((14,18,76),(62,20,92),(40,50,160),(110,50,170),
                 [GOLD, LILAC, MINT, CREAM, SKY], [GOLD, LILAC, MINT, CREAM, SKY]),
    "goodfriday":((38,30,66),(66,30,44),(80,70,140),(120,70,90),
                 [CREAM, GOLD, LILAC, WHITE, YELLOW], [CREAM, GOLD, LILAC, WHITE, YELLOW]),
    "easter":   ((70,30,90),(16,80,90),(150,80,180),(40,160,150),
                 [PINK, YELLOW, MINT, SKY, CORAL], [PINK, YELLOW, MINT, SKY, CORAL]),
    "term":     ((12,34,84),(92,18,30),(30,70,160),(140,20,40),
                 [GOLD, SKY, MINT, CORAL, CREAM], [GOLD, SKY, MINT, CORAL, CREAM]),
}

# key, headline, motif, theme, wish line
BANNERS = [
    ("new-year", "Happy New Year!", "fireworks", "newyear",
     "Wishing our learners, parents and staff a blessed new year."),
    ("new-years-eve", "Happy New Year's Eve!", "fireworks", "newyear",
     "Wishing our learners, parents and staff a blessed year ahead."),
    ("christmas", "Merry Christmas!", "tree", "festive",
     "Wishing our learners, parents and staff a blessed festive season."),
    ("christmas-eve", "Merry Christmas Eve!", "tree", "festive",
     "Wishing our learners, parents and staff a blessed festive season."),
    ("boxing-day", "Happy Boxing Day!", "gifts", "festive",
     "Wishing our learners, parents and staff a blessed festive season."),
    ("jamhuri", "Happy Jamhuri Day!", "flag", "kenya",
     "Wishing our learners, parents and staff a proud Jamhuri Day."),
    ("madaraka", "Happy Madaraka Day!", "flag", "kenya",
     "Wishing our learners, parents and staff a proud Madaraka Day."),
    ("mashujaa", "Happy Mashujaa Day!", "medal", "kenya",
     "Wishing our learners, parents and staff a proud Mashujaa Day."),
    ("labour-day", "Happy Labour Day!", "tools", "kenya",
     "Wishing our learners, parents and staff a restful Labour Day."),
    ("valentines", "Happy Valentine's Day!", "hearts", "valentine",
     "Wishing our learners, parents and staff a day full of love."),
    ("womens-day", "Happy Women's Day!", "flowers", "purple",
     "Celebrating the women in our school family today."),
    ("mothers-day", "Happy Mother's Day!", "flowers", "mothers",
     "Celebrating the mothers in our school family today."),
    ("fathers-day", "Happy Father's Day!", "tie", "fathers",
     "Celebrating the fathers in our school family today."),
    ("teachers-day", "Happy Teachers' Day!", "book-apple", "teachers",
     "Thanking our teachers for guiding our learners."),
    ("african-child", "Day of the African Child", "stars", "african",
     "Celebrating every African child's bright future."),
    ("mazingira", "Happy Mazingira Day!", "globe", "mazingira",
     "Caring for our environment, together as a school."),
    ("eid-al-fitr", "Eid Mubarak!", "crescent-star", "eid",
     "Wishing our learners, parents and staff a blessed Eid."),
    ("eid-al-adha", "Eid Mubarak!", "crescent", "eid",
     "Wishing our learners, parents and staff a blessed Eid."),
    ("ramadan", "Ramadan Mubarak!", "lantern", "ramadan",
     "Wishing our learners, parents and staff a blessed Ramadan."),
    ("mawlid", "Blessed Mawlid!", "crescent", "ramadan",
     "Wishing our learners, parents and staff a blessed Mawlid."),
    ("islamic-new-year", "Happy Islamic New Year!", "crescent-star", "eid",
     "Wishing our learners, parents and staff a blessed Islamic New Year."),
    ("good-friday", "Blessed Good Friday", "cross", "goodfriday",
     "Wishing our learners, parents and staff a blessed Good Friday."),
    ("easter-monday", "Happy Easter!", "eggs", "easter",
     "Wishing our learners, parents and staff a joyful Easter."),
    ("generic", "Warm Wishes!", "stars-gifts", "festive",
     "Wishing our learners, parents and staff all the best."),
    ("term", "Welcome to a New Term!", "book-bell", "term",
     "Welcome back, learners, parents and staff!"),
]

def font(p, s): return ImageFont.truetype(p, s)

def save(img, out):
    for q in (78, 76, 74, 72, 70, 68):
        img.save(out, quality=q, optimize=True, progressive=True)
        if os.path.getsize(out) < 250_000:
            break
    print(os.path.basename(out), img.size, os.path.getsize(out), "q", q)
    return os.path.getsize(out)

def base_photo(theme, seed):
    gl, gr, vl, vr, _, cols = theme
    src = Image.open(SRC).convert("RGB")
    photo = src.crop((0, 680, 1152, 1328)).resize((W, H), Image.LANCZOS)
    photo = ImageEnhance.Color(photo).enhance(1.24)
    photo = ImageEnhance.Contrast(photo).enhance(1.12)
    photo = ImageEnhance.Brightness(photo).enhance(1.02)
    photo = ImageEnhance.Sharpness(photo).enhance(1.55)
    img = photo.convert("RGBA")
    overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)
    grad_h = 420
    small = Image.new("RGBA", (120, 42), (0, 0, 0, 0))
    sp = small.load()
    for yy in range(42):
        t = yy / 42
        alpha = int(215 * (1 - t) ** 1.3)
        for xx in range(120):
            u = xx / 119
            sp[xx, yy] = (int(gl[0]+(gr[0]-gl[0])*u), int(gl[1]+(gr[1]-gl[1])*u),
                          int(gl[2]+(gr[2]-gl[2])*u), alpha)
    overlay.paste(small.resize((W, grad_h), Image.BILINEAR), (0, 0))
    for i in range(90):
        od.line([(0, H-90+i), (W, H-90+i)], fill=(0, 0, 0, int(55*i/90)))
    img = Image.alpha_composite(img, overlay)
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(glow).ellipse([180, -135, 1020, 345], fill=(255, 190, 60, 100))
    img = Image.alpha_composite(img, glow.filter(ImageFilter.GaussianBlur(71)))
    vig = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    vd = ImageDraw.Draw(vig)
    vd.ellipse([-315, -225, 465, 390], fill=vl + (70,))
    vd.ellipse([735, -240, 1515, 405], fill=vr + (76,))
    vd.ellipse([285, 420, 915, 885], fill=(255, 170, 40, 34))
    img = Image.alpha_composite(img, vig.filter(ImageFilter.GaussianBlur(90)))
    rng = random.Random(seed)
    bok = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    bd = ImageDraw.Draw(bok)
    for _ in range(46):
        bx = rng.choice([rng.uniform(0, 248), rng.uniform(953, W), rng.uniform(0, W)])
        by = rng.uniform(0, 322) if bx < 248 or bx > 953 else rng.uniform(0, 113)
        br = rng.uniform(8, 32)
        bc = rng.choice(cols)
        bd.ellipse([bx-br, by-br, bx+br, by+br], fill=bc + (rng.randint(26, 62),))
        bd.ellipse([bx-br, by-br, bx+br, by+br], outline=bc + (90,), width=2)
    img = Image.alpha_composite(img, bok.filter(ImageFilter.GaussianBlur(5)))
    return img, rng

class Canvas:
    def __init__(self, img, rng, theme):
        self.img, self.rng, self.theme = img, rng, theme
        self.d = ImageDraw.Draw(img, "RGBA")
        self.cx = W // 2

    def segments(self, segs, y, f, stroke=2, shadow=True):
        d, cx = self.d, self.cx
        gap = d.textlength(" ", font=f)
        widths = [d.textlength(t, font=f) for t, _ in segs]
        tw = sum(widths) + gap * (len(segs) - 1)
        x = cx - tw / 2
        for (t, c), w in zip(segs, widths):
            if shadow:
                for dx, dy, a in [(5, 6, 120), (4, 5, 160), (2, 3, 200)]:
                    d.text((x+dx, y+dy), t, font=f, fill=(0, 0, 0, a),
                           stroke_width=stroke, stroke_fill=(0, 0, 0, a))
            d.text((x, y), t, font=f, fill=c, stroke_width=stroke,
                   stroke_fill=(20, 10, 5, 255))
            x += w + gap
        return tw

    def star(self, cx0, cy0, R, fill):
        pts = []
        for i in range(10):
            ang = -math.pi/2 + i*math.pi/5
            rad = R if i % 2 == 0 else R*0.45
            pts.append((cx0 + rad*math.cos(ang), cy0 + rad*math.sin(ang)))
        self.d.polygon(pts, fill=fill)

    def sparkle(self, x, y, r, colour=(255, 220, 110)):
        d = self.d
        for rr, a in [(r*1.5, 16), (r*1.1, 26)]:
            d.ellipse([x-rr, y-rr, x+rr, y+rr], fill=colour + (a,))
        d.line([(x-r, y), (x+r, y)], fill=colour + (230,), width=3)
        d.line([(x, y-r), (x, y+r)], fill=colour + (230,), width=3)
        d.line([(x-r*.6, y-r*.6), (x+r*.6, y+r*.6)], fill=colour + (160,), width=2)
        d.line([(x-r*.6, y+r*.6), (x+r*.6, y-r*.6)], fill=colour + (160,), width=2)
        d.ellipse([x-3, y-3, x+3, y+3], fill=(255, 255, 255, 240))

    def gift(self, x, y, w, h, body, ribbon, lid=None):
        d = self.d
        lid = lid or body
        d.ellipse([x-6, y+h-9, x+w+6, y+h+12], fill=(30, 25, 20, 255))
        dep = int(w*0.20)
        d.polygon([(x+w-5, y+h*.22), (x+w+dep, y+h*.22-dep//2),
                   (x+w+dep, y+h-dep//2), (x+w-5, y+h)],
                  fill=tuple(int(c*.58) for c in body) + (255,))
        d.polygon([(x, y+h*.10), (x+dep, y+h*.10-dep//2),
                   (x+w+dep, y+h*.10-dep//2), (x+w, y+h*.10)],
                  fill=tuple(min(255, int(c+(255-c)*.45)) for c in body) + (255,))
        d.rounded_rectangle([x+5, y+h*.22, x+w-5, y+h], radius=6,
                            fill=body + (255,), outline=(255, 255, 255, 70), width=2)
        d.rounded_rectangle([x+5, y+h*.22, x+w*.42, y+h],
                            radius=max(1, min(6, int((w*.42-5)/2)-1)),
                            fill=tuple(min(255, int(c+(255-c)*.22)) for c in body) + (255,))
        rw = max(8, w*.16)
        d.rectangle([x+w/2-rw/2, y+h*.22, x+w/2+rw/2, y+h], fill=ribbon + (255,))
        d.rounded_rectangle([x, y+h*.10, x+w, y+h*.30], radius=6,
                            fill=lid + (255,), outline=(0, 0, 0, 60), width=2)
        d.rectangle([x+w/2-rw/2, y+h*.10, x+w/2+rw/2, y+h*.30], fill=ribbon + (255,))
        cxg, byg, bw, bh = x+w/2, y+h*.10, w*.30, h*.20
        for sgn in (-1, 1):
            box = [cxg+(sgn*bw if sgn < 0 else 0), byg-bh,
                   cxg+(0 if sgn < 0 else bw), byg+bh*.25]
            d.ellipse(box, fill=ribbon + (255,), outline=(0, 0, 0, 70), width=2)
            d.ellipse([box[0]+bw*.25, box[1]+bh*.25, box[2]-bw*.25, box[3]-bh*.25],
                      fill=tuple(min(255, int(c+(255-c)*.35)) for c in ribbon) + (255,))
        d.ellipse([cxg-rw*.55, byg-bh*.35, cxg+rw*.55, byg+bh*.35],
                  fill=ribbon + (255,), outline=(0, 0, 0, 70), width=2)

    # ---- occasion motifs, centred (cx, cy), half-size s, kept at the sides ----
    def motif(self, kind, cx, cy, s, flip=1):
        d, rng = self.d, self.rng
        cols = self.theme[5]
        if kind == "fireworks":
            for ox, oy, r, c in [(0, -s*.25, s*.95, GOLD), (-s*.55, s*.5, s*.55, SKY),
                                 (s*.55, s*.55, s*.5, PINK)]:
                for i in range(14):
                    a = i*math.pi/7
                    x1, y1 = cx+ox+r*.35*math.cos(a), cy+oy+r*.35*math.sin(a)
                    x2, y2 = cx+ox+r*math.cos(a), cy+oy+r*math.sin(a)
                    d.line([(x1, y1), (x2, y2)], fill=c + (255,), width=4)
                    d.ellipse([x2-4, y2-4, x2+4, y2+4], fill=(255, 255, 255, 255))
                d.ellipse([cx+ox-6, cy+oy-6, cx+ox+6, cy+oy+6], fill=c + (255,))
        elif kind == "tree":
            for i, (ww, yy) in enumerate([(s*1.5, s*.55), (s*1.15, s*.05), (s*.8, -s*.45)]):
                d.polygon([(cx-ww/2, cy+yy+s*.45), (cx+ww/2, cy+yy+s*.45), (cx, cy+yy-s*.55)],
                          fill=(16, 102, 62, 255), outline=(255, 220, 120, 160))
            d.rectangle([cx-s*.13, cy+s*.95, cx+s*.13, cy+s*1.2], fill=(110, 66, 30, 255))
            self.star(cx, cy-s*1.05, s*.28, GOLD + (255,))
            for _ in range(16):
                bx = cx + rng.uniform(-s*.55, s*.55); by = cy + rng.uniform(-s*.7, s*.85)
                if abs(bx-cx) < s*.62*(1-(cy+s-by)/(2.2*s)) + 6:
                    c = rng.choice(cols)
                    d.ellipse([bx-6, by-6, bx+6, by+6], fill=c + (255,),
                              outline=(255, 255, 255, 200), width=1)
        elif kind in ("gifts", "stars-gifts"):
            self.gift(cx-s*.75, cy-s*.55, s*1.35, s*1.3, (178, 24, 43), GOLD, (140, 16, 34))
            self.gift(cx+s*.15, cy+s*.25, s*.95, s*.9, (16, 102, 62), GOLD, (12, 78, 47))
            if kind == "stars-gifts":
                self.star(cx-s*.6, cy-s*1.0, s*.3, GOLD + (255,))
                self.star(cx+s*.75, cy-s*.85, s*.22, MINT + (255,))
        elif kind == "flag":
            # Kenyan flag: black/red/green, white fimbriation, Maasai shield + spears
            fx, fy, fw, fh = cx-s*.8, cy-s*.75, s*1.7, s*1.15
            d.line([(fx-4, fy-s*.25), (fx-4, fy+fh+s*.45)], fill=(212, 175, 55, 255), width=6)
            self.star(fx-4, fy-s*.32, s*.14, GOLD + (255,))
            bands = [(18, 18, 18), (255, 255, 255), (196, 30, 42),
                     (255, 255, 255), (20, 122, 62)]
            heights = [.30, .05, .30, .05, .30]
            yy = fy
            for c, hf in zip(bands, heights):
                hh = fh*hf
                pts = []
                for i in range(13):
                    t = i/12
                    pts.append((fx+fw*t, yy + s*.10*math.sin(t*math.pi*1.2)))
                for i in range(12, -1, -1):
                    t = i/12
                    pts.append((fx+fw*t, yy+hh + s*.10*math.sin(t*math.pi*1.2)))
                d.polygon(pts, fill=c + (255,))
                yy += hh
            d.rectangle([fx, fy, fx+fw, fy+fh], outline=(255, 205, 64, 220), width=3)
            scx, scy = fx+fw/2, fy+fh/2 + s*.05
            for sgn in (-1, 1):  # spears
                d.line([(scx+sgn*s*.34, scy-s*.42), (scx-sgn*s*.34, scy+s*.42)],
                       fill=(240, 240, 240, 255), width=4)
            d.ellipse([scx-s*.20, scy-s*.40, scx+s*.20, scy+s*.40],
                      fill=(196, 30, 42, 255), outline=(255, 255, 255, 255), width=3)
            d.ellipse([scx-s*.09, scy-s*.40, scx+s*.09, scy+s*.40], fill=(18, 18, 18, 255))
            d.ellipse([scx-s*.045, scy-s*.40, scx+s*.045, scy+s*.40], fill=(255, 255, 255, 255))
        elif kind == "medal":
            d.polygon([(cx-s*.5, cy-s*1.1), (cx-s*.08, cy-s*1.1), (cx+s*.18, cy-s*.1),
                       (cx-s*.25, cy-s*.1)], fill=(196, 30, 42, 255))
            d.polygon([(cx+s*.08, cy-s*1.1), (cx+s*.5, cy-s*1.1), (cx+s*.25, cy-s*.1),
                       (cx-s*.18, cy-s*.1)], fill=(20, 122, 62, 255))
            d.ellipse([cx-s*.62, cy-s*.25, cx+s*.62, cy+s*1.0], fill=GOLD + (255,),
                      outline=(255, 255, 255, 255), width=4)
            d.ellipse([cx-s*.46, cy-s*.09, cx+s*.46, cy+s*.84],
                      outline=(150, 100, 10, 255), width=3)
            self.star(cx, cy+s*.38, s*.34, (178, 24, 43, 255))
        elif kind == "tools":
            # gear + star
            for i in range(8):
                a = i*math.pi/4
                gx, gy = cx+s*.68*math.cos(a), cy+s*.68*math.sin(a)
                d.ellipse([gx-s*.2, gy-s*.2, gx+s*.2, gy+s*.2], fill=(150, 170, 190, 255))
            d.ellipse([cx-s*.72, cy-s*.72, cx+s*.72, cy+s*.72], fill=(170, 190, 210, 255),
                      outline=(255, 255, 255, 255), width=3)
            d.ellipse([cx-s*.4, cy-s*.4, cx+s*.4, cy+s*.4], fill=(30, 50, 80, 255))
            self.star(cx, cy, s*.3, GOLD + (255,))
        elif kind == "hearts":
            def heart(hx, hy, hs, c):
                pts = []
                for i in range(41):
                    t = i/40*2*math.pi
                    px = 16*math.sin(t)**3
                    py = 13*math.cos(t)-5*math.cos(2*t)-2*math.cos(3*t)-math.cos(4*t)
                    pts.append((hx+px*hs/16, hy-py*hs/16))
                d.polygon(pts, fill=c + (255,), outline=(255, 255, 255, 220))
            heart(cx, cy-s*.15, s*.85, (230, 30, 70))
            heart(cx-s*.7, cy+s*.55, s*.45, PINK)
            heart(cx+s*.72, cy+s*.5, s*.4, (255, 90, 120))
            d.ellipse([cx-s*.34, cy-s*.62, cx-s*.1, cy-s*.38], fill=(255, 255, 255, 150))
        elif kind == "flowers":
            def flower(fx, fy, fs, petal):
                for i in range(6):
                    a = i*math.pi/3
                    px, py = fx+fs*.62*math.cos(a), fy+fs*.62*math.sin(a)
                    d.ellipse([px-fs*.42, py-fs*.42, px+fs*.42, py+fs*.42],
                              fill=petal + (255,), outline=(255, 255, 255, 200), width=2)
                d.ellipse([fx-fs*.34, fy-fs*.34, fx+fs*.34, fy+fs*.34], fill=GOLD + (255,),
                          outline=(255, 255, 255, 255), width=2)
            d.line([(cx, cy+s*.2), (cx, cy+s*1.15)], fill=(20, 122, 62, 255), width=6)
            d.ellipse([cx-s*.55, cy+s*.65, cx-s*.02, cy+s*.95], fill=(30, 160, 80, 255))
            d.ellipse([cx+s*.02, cy+s*.8, cx+s*.55, cy+s*1.1], fill=(20, 140, 70, 255))
            flower(cx, cy-s*.25, s*.72, cols[0])
            flower(cx-s*.72, cy+s*.45, s*.42, cols[1])
            flower(cx+s*.72, cy+s*.4, s*.46, cols[3] if len(cols) > 3 else cols[0])
        elif kind == "tie":
            d.polygon([(cx-s*.3, cy-s*1.0), (cx+s*.3, cy-s*1.0), (cx+s*.2, cy-s*.62),
                       (cx-s*.2, cy-s*.62)], fill=(22, 62, 120, 255),
                      outline=(255, 255, 255, 255))
            d.polygon([(cx-s*.2, cy-s*.62), (cx+s*.2, cy-s*.62), (cx+s*.42, cy+s*.55),
                       (cx, cy+s*1.1), (cx-s*.42, cy+s*.55)], fill=(178, 24, 43, 255),
                      outline=(255, 255, 255, 255))
            for i in range(3):
                yy = cy-s*.35+i*s*.42
                d.line([(cx-s*.26, yy+s*.18), (cx+s*.26, yy-s*.18)], fill=GOLD + (255,), width=7)
            self.star(cx+s*.68, cy-s*.75, s*.26, GOLD + (255,))
            self.star(cx-s*.68, cy-s*.6, s*.2, SKY + (255,))
        elif kind in ("book-apple", "book-bell"):
            # open book
            d.polygon([(cx, cy-s*.45), (cx-s*.95, cy-s*.7), (cx-s*.95, cy+s*.55),
                       (cx, cy+s*.8)], fill=(255, 250, 235, 255), outline=(150, 100, 40, 255))
            d.polygon([(cx, cy-s*.45), (cx+s*.95, cy-s*.7), (cx+s*.95, cy+s*.55),
                       (cx, cy+s*.8)], fill=(255, 244, 214, 255), outline=(150, 100, 40, 255))
            d.line([(cx, cy-s*.45), (cx, cy+s*.8)], fill=(150, 100, 40, 255), width=4)
            for i in range(3):
                yy = cy-s*.28+i*s*.3
                d.line([(cx-s*.78, yy), (cx-s*.16, yy+s*.14)], fill=(120, 130, 150, 255), width=4)
                d.line([(cx+s*.16, yy+s*.14), (cx+s*.78, yy)], fill=(120, 130, 150, 255), width=4)
            d.polygon([(cx-s*.95, cy+s*.55), (cx, cy+s*.8), (cx+s*.95, cy+s*.55),
                       (cx+s*.95, cy+s*.75), (cx, cy+s*1.0), (cx-s*.95, cy+s*.75)],
                      fill=(178, 24, 43, 255))
            if kind == "book-apple":
                ax, ay = cx, cy+s*.18  # big apple on the open book
                d.ellipse([ax-s*.4, ay-s*.36, ax+s*.4, ay+s*.46], fill=(220, 30, 50, 255),
                          outline=(255, 255, 255, 255), width=4)
                d.line([(ax, ay-s*.34), (ax+s*.1, ay-s*.62)], fill=(110, 66, 30, 255), width=6)
                d.ellipse([ax+s*.06, ay-s*.74, ax+s*.58, ay-s*.42], fill=(30, 170, 80, 255),
                          outline=(255, 255, 255, 220), width=2)
                d.ellipse([ax-s*.24, ay-s*.2, ax-s*.02, ay+s*.1], fill=(255, 255, 255, 150))
            else:
                bx, by = cx, cy-s*.05  # big bell over the open book
                d.pieslice([bx-s*.46, by-s*.62, bx+s*.46, by+s*.3], 180, 360,
                           fill=GOLD + (255,), outline=(255, 255, 255, 255), width=4)
                d.rectangle([bx-s*.46, by-s*.16, bx+s*.46, by+s*.22], fill=GOLD + (255,))
                d.rectangle([bx-s*.56, by+s*.22, bx+s*.56, by+s*.4], fill=(212, 160, 30, 255),
                            outline=(255, 255, 255, 255), width=3)
                d.ellipse([bx-s*.14, by+s*.4, bx+s*.14, by+s*.68], fill=(178, 24, 43, 255),
                          outline=(255, 255, 255, 255), width=3)
                d.ellipse([bx-s*.12, by-s*.8, bx+s*.12, by-s*.56], fill=GOLD + (255,),
                          outline=(255, 255, 255, 255), width=3)
                d.line([(bx-s*.3, by-s*.44), (bx-s*.34, by+s*.18)],
                       fill=(255, 255, 255, 170), width=6)
        elif kind == "stars":
            self.star(cx, cy-s*.15, s*.85, GOLD + (255,))
            self.star(cx, cy-s*.15, s*.55, CORAL + (255,))
            self.star(cx-s*.75, cy+s*.6, s*.34, MINT + (255,))
            self.star(cx+s*.78, cy+s*.55, s*.3, SKY + (255,))
            self.star(cx+s*.7, cy-s*.85, s*.22, PINK + (255,))
        elif kind == "globe":
            d.ellipse([cx-s*.8, cy-s*.8, cx+s*.8, cy+s*.8], fill=(40, 140, 220, 255),
                      outline=(255, 255, 255, 255), width=4)
            for bx, by, br in [(-.35, -.3, .34), (.3, -.15, .3), (-.1, .35, .36), (.45, .4, .24)]:
                d.ellipse([cx+(bx-br)*s, cy+(by-br)*s, cx+(bx+br)*s, cy+(by+br)*s],
                          fill=(40, 180, 90, 255))
            d.ellipse([cx-s*.36, cy-s*.8, cx+s*.36, cy+s*.8], outline=(255, 255, 255, 170), width=3)
            d.line([(cx-s*.8, cy), (cx+s*.8, cy)], fill=(255, 255, 255, 170), width=3)
            for sgn in (-1, 1):  # leaves
                lx, ly = cx+sgn*s*.85, cy-s*.75
                pts = [(lx, ly), (lx+sgn*s*.5, ly-s*.35), (lx+sgn*s*.55, ly+s*.15),
                       (lx+sgn*s*.1, ly+s*.3)]
                d.polygon(pts, fill=(50, 200, 100, 255), outline=(255, 255, 255, 220))
        elif kind in ("crescent", "crescent-star", "lantern"):
            if kind == "lantern":
                lx, ly = cx, cy+s*.12
                d.line([(lx, cy-s*1.3), (lx, ly-s*.92)], fill=GOLD + (255,), width=4)
                d.ellipse([lx-s*.14, ly-s*1.06, lx+s*.14, ly-s*.82],
                          outline=GOLD + (255,), width=4)
                for rr, a in [(s*.95, 30), (s*.72, 44)]:
                    d.ellipse([lx-rr, ly-rr, lx+rr, ly+rr], fill=(255, 190, 60, a))
                # domed cap + finial
                d.polygon([(lx-s*.5, ly-s*.52), (lx+s*.5, ly-s*.52), (lx+s*.2, ly-s*.88),
                           (lx-s*.2, ly-s*.88)], fill=(150, 100, 16, 255),
                          outline=GOLD + (255,), width=3)
                # glass body with dark ribs + flame
                d.rounded_rectangle([lx-s*.5, ly-s*.52, lx+s*.5, ly+s*.58],
                                    radius=int(s*.34), fill=(255, 196, 84, 255),
                                    outline=(120, 76, 10, 255), width=5)
                d.ellipse([lx-s*.17, ly-s*.34, lx+s*.17, ly+s*.42], fill=(255, 122, 26, 255))
                d.ellipse([lx-s*.08, ly-s*.16, lx+s*.08, ly+s*.34], fill=(255, 238, 170, 255))
                for fx in (-.5, -.25, 0, .25, .5):
                    d.line([(lx+fx*s, ly-s*.5), (lx+fx*s*.82, ly+s*.56)],
                           fill=(120, 76, 10, 255), width=4)
                d.line([(lx-s*.5, ly+s*.02), (lx+s*.5, ly+s*.02)],
                       fill=(120, 76, 10, 255), width=4)
                d.polygon([(lx-s*.42, ly+s*.58), (lx+s*.42, ly+s*.58), (lx+s*.18, ly+s*.86),
                           (lx-s*.18, ly+s*.86)], fill=(150, 100, 16, 255),
                          outline=GOLD + (255,), width=3)
                d.line([(lx, ly+s*.86), (lx, ly+s*1.08)], fill=GOLD + (255,), width=4)
                self.star(lx, ly+s*1.2, s*.16, GOLD + (255,))
            else:
                layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
                ld = ImageDraw.Draw(layer)  # replace mode: punches the crescent
                ld.ellipse([cx-s*.8, cy-s*.8, cx+s*.8, cy+s*.8], fill=GOLD + (255,))
                ld.ellipse([cx-s*.35, cy-s*.95, cx+s*1.05, cy+s*.65], fill=(0, 0, 0, 0))
                self.img.alpha_composite(layer)
                self.d = ImageDraw.Draw(self.img, "RGBA")
                d = self.d
                if kind == "crescent-star":
                    self.star(cx+s*.55, cy-s*.5, s*.34, GOLD + (255,))
                    self.star(cx+s*.85, cy+s*.35, s*.18, CREAM + (255,))
        elif kind == "cross":
            for i in range(8):
                a = i*math.pi/4
                d.line([(cx+s*.62*math.cos(a), cy+s*.62*math.sin(a)),
                        (cx+s*1.2*math.cos(a), cy+s*1.2*math.sin(a))],
                       fill=(255, 220, 130, 150), width=5)
            # tall narrow cross, arm high — reads as a cross, not a gift
            d.rectangle([cx-s*.15, cy-s*1.15, cx+s*.15, cy+s*1.05],
                        fill=(150, 96, 28, 255), outline=(255, 240, 200, 255), width=3)
            d.rectangle([cx-s*.54, cy-s*.72, cx+s*.54, cy-s*.42],
                        fill=(150, 96, 28, 255), outline=(255, 240, 200, 255), width=3)
            d.rectangle([cx-s*.15, cy-s*1.15, cx-s*.02, cy+s*1.05], fill=(196, 140, 52, 255))
            d.rectangle([cx-s*.54, cy-s*.72, cx+s*.54, cy-s*.57], fill=(196, 140, 52, 255))
        elif kind == "eggs":
            # sunrise behind, three big decorated eggs in front
            d.pieslice([cx-s*.85, cy-s*1.15, cx+s*.85, cy+s*.55], 180, 360,
                       fill=(255, 170, 60, 220))
            for i in range(7):
                a = math.pi + i*math.pi/6
                d.line([(cx+s*.92*math.cos(a), cy-s*.3+s*.92*math.sin(a)),
                        (cx+s*1.18*math.cos(a), cy-s*.3+s*1.18*math.sin(a))],
                       fill=GOLD + (255,), width=5)
            for ox, oy, c in [(-s*.52, s*.28, PINK), (s*.52, s*.28, MINT), (0, s*.05, SKY)]:
                d.ellipse([cx+ox-s*.38, cy+oy-s*.52, cx+ox+s*.38, cy+oy+s*.62],
                          fill=c + (255,), outline=(255, 255, 255, 255), width=4)
                for j in range(3):
                    yy = cy+oy-s*.24+j*s*.3
                    d.line([(cx+ox-s*.32, yy), (cx+ox+s*.32, yy)],
                           fill=(255, 255, 255, 235), width=6)
                for dx, dy in [(-.18, -.38), (.16, -.08), (-.14, .24), (.18, .44)]:
                    d.ellipse([cx+ox+dx*s-5, cy+oy+dy*s-5, cx+ox+dx*s+5, cy+oy+dy*s+5],
                              fill=GOLD + (255,))

    def garland(self):
        d, cols = self.d, self.theme[5]
        for swag in range(4):
            gx0, gx1 = swag*300-30, swag*300+330
            pts = [(gx0+(gx1-gx0)*i/40, 3+56*math.sin(math.pi*i/40)) for i in range(41)]
            d.line(pts, fill=(16, 88, 50, 255), width=8)
            d.line([(q[0], q[1]-2) for q in pts], fill=(46, 156, 88, 255), width=3)
            for i in range(1, 10):
                t = i/10
                lx, ly = gx0+(gx1-gx0)*t, 6+56*math.sin(math.pi*t)
                c = cols[(i+swag) % len(cols)]
                d.ellipse([lx-14, ly-3, lx+14, ly+26], fill=c + (52,))
                d.ellipse([lx-6, ly+4, lx+6, ly+19], fill=c + (255,))
                d.ellipse([lx-2, ly+6, lx+2, ly+11], fill=(255, 255, 255, 235))

    def confetti(self, n=70, ymax=352):
        d, rng, cols = self.d, self.rng, self.theme[5]
        for _ in range(n):
            x, y = rng.uniform(18, W-18), rng.uniform(12, ymax)
            if 225 < x < 975 and 158 < y < 352:
                continue
            c = rng.choice(cols) + (rng.randint(170, 255),)
            a, ln, wd = rng.uniform(0, math.pi), rng.uniform(7, 14), rng.uniform(3, 5)
            pts = [(x+dx*math.cos(a)-dy*math.sin(a), y+dx*math.sin(a)+dy*math.cos(a))
                   for dx, dy in [(-ln/2, -wd/2), (ln/2, -wd/2), (ln/2, wd/2), (-ln/2, wd/2)]]
            d.polygon(pts, fill=c)

    def frame(self):
        d = self.d
        d.rectangle([0, 0, W-1, H-1], outline=(212, 175, 55, 255), width=6)
        d.rectangle([12, 12, W-13, H-13], outline=(255, 220, 120, 190), width=2)
        d.rectangle([21, 21, W-22, H-22], outline=(212, 175, 55, 120), width=2)
        for qx, qy, sx, sy in [(21, 21, 1, 1), (W-21, 21, -1, 1),
                               (21, H-21, 1, -1), (W-21, H-21, -1, -1)]:
            d.line([(qx, qy), (qx+sx*113, qy)], fill=(255, 205, 64, 255), width=5)
            d.line([(qx, qy), (qx, qy+sy*83)], fill=(255, 205, 64, 255), width=5)
            d.ellipse([qx+sx*113-8, qy-8, qx+sx*113+8, qy+8], fill=(178, 24, 43, 255),
                      outline=(255, 205, 64, 255), width=2)
            d.ellipse([qx-8, qy+sy*83-8, qx+8, qy+sy*83+8], fill=(16, 102, 62, 255),
                      outline=(255, 205, 64, 255), width=2)
            self.star(qx+sx*26, qy+sy*26, 14, (255, 205, 64, 255))

def make(key, headline, motif, theme_name, wish):
    theme = THEMES[theme_name]
    img, rng = base_photo(theme, seed=sum(key.encode()) * 7919)
    c = Canvas(img, rng, theme)
    d, cx = c.d, c.cx
    c.garland()
    c.confetti()
    # occasion motifs: top sides + bottom corners (legs/ground only, faces clear)
    c.motif(motif, 96, 150, 62, flip=1)
    c.motif(motif, W-96, 150, 62, flip=-1)
    c.motif(motif, 82, 596, 46, flip=1)
    c.motif(motif, W-82, 596, 46, flip=-1)
    for sx, sy, sr in [(175, 68, 12), (1028, 53, 11), (68, 322, 9), (1133, 315, 10),
                       (225, 158, 8), (975, 150, 8), (570, 14, 7), (645, 18, 6),
                       (203, 600, 9), (998, 548, 8)]:
        c.sparkle(sx, sy, sr)
    # Headline — coloured words, extra visible (fixed block like final4)
    words = headline.split()
    cols = theme[4]
    segs = [(t, cols[i % len(cols)]) for i, t in enumerate(words)]
    size = 107
    def head_w(s):
        f = font(SERIF_I, s)
        return (sum(d.textlength(t, font=f) for t in words)
                + d.textlength(" ", font=f) * (len(words)-1))
    while head_w(size) > W-395 and size > 52:
        size -= 4
    c.segments(segs, 50 + (107-size)//2, font(SERIF_I, size), stroke=4)
    y = 171
    d.line([(cx-195, y), (cx-26, y)], fill=(212, 175, 55, 255), width=3)
    d.line([(cx+26, y), (cx+195, y)], fill=(212, 175, 55, 255), width=3)
    c.star(cx, y, 12, (255, 205, 64, 255))
    # Wish line in translucent cream pill — dark coloured words, max contrast
    y = 189
    dark = [(92, 18, 30), (178, 24, 43), (16, 102, 62), (22, 62, 120), (92, 18, 30)]
    wish_words = wish.split()
    wish_segs = [(t, dark[i % len(dark)]) for i, t in enumerate(wish_words)]
    wsize = 32
    def wish_w(s):
        f = font(SANS_B, s)
        return (sum(d.textlength(t, font=f) for t in wish_words)
                + d.textlength(" ", font=f) * (len(wish_words)-1))
    while wish_w(wsize) > W-150 and wsize > 24:
        wsize -= 1
    ww = wish_w(wsize)
    d.rounded_rectangle([cx-ww/2-23, y-6, cx+ww/2+23, y+42], radius=24,
                        fill=(255, 246, 220, 232), outline=(212, 175, 55, 255), width=2)
    c.segments(wish_segs, y, font(SANS_B, wsize), stroke=0, shadow=False)
    c.segments([("MUKUYU", GOLD), ("JUNIOR", WHITE), ("SECONDARY", GOLD), ("SCHOOL", WHITE)],
               240, font(SANS_B, 41), stroke=2)
    c.segments([("Hard", RED), ("Work", GOLD), ("Pays", MINT)],
               291, font(SERIF_I, 36), stroke=2)
    # Website link pill ON the photo
    y = 341
    lf = font(SANS_B, 30)
    lw = d.textlength(LINK, font=lf)
    x0, x1 = cx-lw/2-26, cx+lw/2+26
    d.rounded_rectangle([x0, y, x1, y+47], radius=23,
                        fill=(92, 18, 30, 235), outline=(255, 205, 64, 255), width=2)
    d.text((cx-lw/2, y+7), LINK, font=lf, fill=WHITE)
    ky = y+55
    for i, col in enumerate([(18, 18, 18), (196, 30, 42), (20, 122, 62)]):
        d.rectangle([cx-83, ky+i*5, cx+83, ky+i*5+5], fill=col + (238,))
    d.rectangle([cx-83, ky, cx+83, ky+15], outline=(255, 205, 64, 210), width=2)
    c.frame()
    out = os.path.join(OUTDIR, key + ".jpg")
    return save(c.img.convert("RGB"), out)

def contact_sheet():
    cols_n, tw, th, lh = 5, 480, 270, 30
    rows = math.ceil(len(BANNERS)/cols_n)
    sheet = Image.new("RGB", (cols_n*tw, rows*(th+lh)), (24, 24, 28))
    d = ImageDraw.Draw(sheet)
    f = font(SANS_B, 20)
    for i, (key, *_rest) in enumerate(BANNERS):
        x, y = (i % cols_n)*tw, (i//cols_n)*(th+lh)
        thumb = Image.open(os.path.join(OUTDIR, key + ".jpg")).resize((tw, th), Image.LANCZOS)
        sheet.paste(thumb, (x, y))
        d.text((x+10, y+th+4), key + ".jpg", font=f, fill=(255, 220, 120))
    sheet.save(CONTACT, quality=82, optimize=True, progressive=True)
    print("contact sheet", CONTACT, sheet.size, os.path.getsize(CONTACT))

if __name__ == "__main__":
    os.makedirs(OUTDIR, exist_ok=True)
    total = 0
    for key, headline, motif, theme_name, wish in BANNERS:
        if key == "boxing-day":  # approved final4 design, resized copy
            img = Image.open(FINAL4).convert("RGB").resize((W, H), Image.LANCZOS)
            total += save(img, os.path.join(OUTDIR, "boxing-day.jpg"))
        else:
            total += make(key, headline, motif, theme_name, wish)
    print("TOTAL", len(BANNERS), "banners", total, "bytes")
    contact_sheet()
