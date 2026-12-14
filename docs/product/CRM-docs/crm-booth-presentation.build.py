"""Builds crm-booth-presentation.pptx from the booth HTML deck's design (coordinates are the HTML's 1600x900 px)."""
import base64, os, re, sys
from lxml import etree
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_CONNECTOR, MSO_SHAPE
from pptx.enum.text import MSO_AUTO_SIZE, PP_ALIGN
from pptx.oxml.ns import qn
from pptx.util import Emu, Pt

SRC, OUT, ICONS = sys.argv[1:4]
INK, MUTE, WHITE = "0F1E4A", "51607A", "FFFFFF"
CY, PU, YE, BL, PI, GR = "19B4EA", "7A3FF2", "FFB020", "2557D6", "E0218A", "0B8F5A"
FONT = "Thonburi"
ASC = 1.02  # baseline sits this many font-sizes below the text box top
ALIGN = {"start": PP_ALIGN.LEFT, "end": PP_ALIGN.RIGHT, "middle": PP_ALIGN.CENTER}


def px(v):
    return Emu(int(round(v * 7620)))  # 1600 px = 13.333 in


def rgb(c):
    return RGBColor.from_string(c)


def set_alpha(solid_fill, a):
    etree.SubElement(solid_fill[0], qn("a:alpha")).set("val", str(int(a * 100000)))


def paint(shape, color, a=1.0):
    shape.fill.solid()
    shape.fill.fore_color.rgb = rgb(color)
    shape.line.fill.background()
    shape.shadow.inherit = False
    if a < 1:
        set_alpha(shape._element.spPr.find(qn("a:solidFill")), a)
    return shape


def poly(s, pts, color):
    fb = s.shapes.build_freeform(pts[0][0], pts[0][1], scale=7620)
    fb.add_line_segments(pts[1:], close=True)
    return paint(fb.convert_to_shape(), color)


def box(s, x, y, w, h, color, kind=MSO_SHAPE.RECTANGLE, a=1.0, adj=None):
    sh = s.shapes.add_shape(kind, px(x), px(y), px(w), px(h))
    if adj is not None:
        sh.adjustments[0] = adj
    return paint(sh, color, a)


def text(s, x, y, t, size, color=INK, bold=True, anchor="start", a=1.0):
    """y is the baseline of the first line, as in the SVG source."""
    lines = t.split("\n")
    w = max(len(l) for l in lines) * size * 0.62 + 20
    left = {"start": x, "end": x - w, "middle": x - w / 2}[anchor]
    tb = s.shapes.add_textbox(px(left), px(y - size * ASC), px(w), px(size * 1.45 * len(lines)))
    tf = tb.text_frame
    tf.word_wrap = False
    tf.auto_size = MSO_AUTO_SIZE.NONE
    tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0
    for i, line in enumerate(lines):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.alignment = ALIGN[anchor]
        r = p.add_run()
        r.text = line
        f = r.font
        f.size, f.bold, f.name = Pt(size * 0.6), bold, FONT
        f.color.rgb = rgb(color)
        rPr = r._r.get_or_add_rPr()
        for tag in ("a:ea", "a:cs"):  # Thai is laid out with the complex-script face
            etree.SubElement(rPr, qn(tag)).set("typeface", FONT)
        if a < 1:
            set_alpha(rPr.find(qn("a:solidFill")), a)
    return tb


def icon(s, name, x, y, w):
    s.shapes.add_picture(f"{ICONS}/{name}.png", px(x), px(y), px(w), px(w))


def arrow(s, x1, y1, x2, y2, color=INK, w=4, head=True):
    c = s.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, px(x1), px(y1), px(x2), px(y2))
    c.line.color.rgb = rgb(color)
    c.line.width = px(w)
    c.shadow.inherit = False
    if head:
        etree.SubElement(c.line._get_or_add_ln(), qn("a:tailEnd")).set("type", "triangle")


def pill(s, x, y, w, t, h=68, size=28):
    box(s, x, y, w, h, WHITE, MSO_SHAPE.ROUNDED_RECTANGLE, adj=0.5)
    arrow(s, x + 26, y + h / 2, x + 52, y + h / 2)
    text(s, x + w / 2 + 22, y + h / 2 + size * 0.36, t, size, anchor="middle")


def head(s, title, sub):
    text(s, 96, 150, title, 72)
    text(s, 96, 206, sub, 30, MUTE, False)
    icon(s, "logo", 1372, 56, 56)
    text(s, 1440, 100, "D CRM", 38)


def stage(s, x0, x1, color, fg, n, ico, title, sub=None, last=False, y0=260, y1=900):
    """One full-height field of a 3-stage flow; call right-to-left so each point overlaps the next field."""
    mid = (y0 + y1) / 2
    poly(s, [(x0, y0), (x1, y0)] + ([(x1, y1)] if last else [(x1 + 80, mid), (x1, y1)]) + [(x0, y1)], color)
    tx = 96 if x0 == 0 else x0 + (130 if last else 120)
    text(s, 1500 if last else x1 - 40, 400, str(n), 150, fg, anchor="end", a=0.28)
    icon(s, ico, tx, 320, 130)
    text(s, tx, 600 if last else 560, title, 62 if last else 54, fg)
    if sub:
        text(s, tx, 652 if last else 610, sub, 30, fg, False)


def chevrons(s, y0, y1, colors, depth):
    """Four 400px fields across the slide; returns the text x of each."""
    for i in reversed(range(4)):
        x0, x1 = 400 * i, 400 * i + 400
        tip = [(x1, y1)] if i == 3 else [(x1 + depth, (y0 + y1) / 2), (x1, y1)]
        poly(s, [(x0, y0), (x1, y0)] + tip + [(x0, y1)], colors[i])
    return [96, 500, 900, 1300]


def gradient(shape):
    shape.fill.gradient()
    shape.fill.gradient_angle = 0
    for stop, c in zip(shape.fill.gradient_stops, ("0A5FC8", CY)):
        stop.color.rgb = rgb(c)
    shape.line.fill.background()
    shape.shadow.inherit = False


prs = Presentation()
prs.slide_width, prs.slide_height = px(1600), px(900)


def new_slide():
    s = prs.slides.add_slide(prs.slide_layouts[6])
    # Slides push in from the right, so every change of slide moves the way the work flows.
    s._element.append(etree.fromstring(
        '<p:transition xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" spd="med"><p:push dir="l"/></p:transition>'))
    return s


with open(f"{ICONS}/logo.png", "wb") as fh:
    fh.write(base64.b64decode(re.search(r"data:image/png;base64,([^\"]+)", open(SRC, encoding="utf8").read()).group(1)))

# Booth palette: blue/navy ground, channel colours survive only as small dots, green is reserved for คำขอ.
BG, SOFT, MID, NAVY, LINE = "F5F9FF", "DCEBFF", "7EA2F0", "163A8C", "8794B0"


def card(s, x, y, w, h, color, r):
    return box(s, x, y, w, h, color, MSO_SHAPE.ROUNDED_RECTANGLE, adj=min(0.5, r / min(w, h)))


def node(s, x, y, w, h, title, sub=None, fill=SOFT, fg=INK, dot=None, size=30, r=28, pad=32):
    card(s, x, y, w, h, fill, r)
    if dot:
        box(s, x + pad - 6, y + h / 2 - 10, 20, 20, dot, MSO_SHAPE.OVAL)
        pad += 28
    if sub:
        text(s, x + pad, y + h / 2 - 2, title, size, fg)
        text(s, x + pad, y + h / 2 + size * 0.95, sub, 21, fg, False)
    else:
        text(s, x + pad, y + h / 2 + size * 0.36, title, size, fg)


def chip(s, cx, y, w, t):
    card(s, cx - w / 2, y, w, 46, WHITE, 23)
    text(s, cx, y + 31, t, 22, INK, anchor="middle")


def page(title, sub):
    s = new_slide()
    s.background.fill.solid()
    s.background.fill.fore_color.rgb = rgb(BG)
    text(s, 96, 130, title, 56)
    text(s, 96, 182, sub, 26, MUTE, False)
    icon(s, "logo", 1372, 56, 56)
    text(s, 1440, 100, "D CRM", 38)
    return s


def lifecycle(s, y):
    for i, (color, fg, title, sub) in enumerate([
        ("CFE0FF", INK, "ส่งแล้ว", "รอผู้รับเรื่องรับงาน"), (MID, INK, "กำลังดำเนินการ", "มีผู้รับผิดชอบ"),
        (BL, WHITE, "เสร็จ", "รอผู้ขอตรวจ"), (GR, WHITE, "ปิด", "ผู้ขอยืนยัน จบงาน"),
    ]):
        x = 96 + 362 * i
        node(s, x, y, 310, 108, title, sub, color, fg, r=54, pad=40)
        if i < 3:
            arrow(s, x + 318, y + 54, x + 354, y + 54, LINE)
    for x, title, sub in ((96, "ส่งกลับ", "ข้อมูลไม่ครบ แก้แล้วส่งใหม่"), (458, "พักไว้", "รอลูกค้าหรือรออะไหล่")):
        arrow(s, x + 44, y + 118, x + 44, y + 164, LINE)
        arrow(s, x + 72, y + 164, x + 72, y + 118, LINE)
        text(s, x + 98, y + 150, title, 26)
        text(s, x + 98, y + 180, sub, 20, MUTE, False)
    text(s, 820, y + 150, "ยกเลิกได้ระหว่างทาง", 26)
    text(s, 820, y + 180, "คำขอยังค้นเจอ พร้อมเหตุผล", 20, MUTE, False)


# 1 ปก
s = new_slide()
s.background.fill.solid()
s.background.fill.fore_color.rgb = rgb(BG)
icon(s, "logo", 96, 60, 110)
text(s, 226, 138, "D CRM", 60)
text(s, 96, 330, "ทุกช่องทาง", 104)
text(s, 96, 450, "ต่อถึงกันเป็นเส้นเดียว", 104, BL)
text(s, 96, 512, "ระบบงานบริการลูกค้าหลังการขาย", 34, MUTE, False)
for y, dot, label in ((600, CY, "โทรศัพท์"), (680, PU, "AI CARE (Chat Bot)"), (760, YE, "อีเมล")):
    node(s, 96, y, 360, 68, label, dot=dot, size=28, r=34)
    arrow(s, 464, y + 34, 532, y + 34, LINE)
card(s, 540, 600, 460, 148, BL, 28)
text(s, 576, 690, "D-Call Workspace", 40, WHITE)
node(s, 540, 760, 460, 68, "Aiyara workflow", fill=NAVY, fg=WHITE, dot=PI, r=34)
for y in (674, 794):
    arrow(s, 1008, y, 1076, y, LINE)
card(s, 1084, 600, 420, 228, GR, 28)
icon(s, "req", 1116, 659, 110)
text(s, 1250, 722, "คำขอ", 72, WHITE)
text(s, 1250, 768, "Request · Ticket", 28, WHITE, False)

# 2 ภาพรวม
s = page("ภาพรวม จากลูกค้าถึงคำขอ", "ทุกช่องทางเข้ามาจบที่คำขอ แล้วพนักงานทำงานต่อในระบบเดียว")
node(s, 96, 250, 290, 90, "โทรศัพท์", dot=CY)
node(s, 96, 358, 290, 90, "AI CARE", "Chat Bot LINE, Browser", dot=PU)
node(s, 96, 488, 290, 110, "อีเมล", "ลูกค้าแจ้ง Incident", dot=YE)
for y in (295, 403, 543):
    arrow(s, 394, y, 442, y, LINE)
card(s, 450, 250, 380, 198, BL, 28)
icon(s, "desk", 480, 272, 60)
text(s, 480, 380, "D-Call Workspace", 34, WHITE)
text(s, 480, 414, "รับเรื่อง ติดต่อกลับ ลง call log", 21, WHITE, False)
card(s, 450, 488, 380, 110, NAVY, 28)
box(s, 478, 533, 20, 20, PI, MSO_SHAPE.OVAL)
text(s, 510, 540, "Aiyara workflow", 30, WHITE)
text(s, 510, 570, "อ่านอีเมล ตรวจเงื่อนไข", 21, WHITE, False)
for y, label in ((349, "mcp / api"), (543, "workflow")):
    arrow(s, 838, y, 1002, y, LINE)
    chip(s, 920, y - 60, 150, label)
card(s, 1010, 250, 210, 348, GR, 28)
icon(s, "req", 1040, 278, 60)
text(s, 1040, 400, "คำขอ", 48, WHITE)
text(s, 1040, 436, "Request", 22, WHITE, False)
arrow(s, 1228, 330, 1272, 330, LINE)
node(s, 1280, 250, 224, 160, "พนักงาน CRM", "ทำตาม process", size=26, pad=22)
arrow(s, 1392, 418, 1392, 440, LINE)
node(s, 1280, 448, 224, 150, "ผู้เกี่ยวข้อง", "รับคำขอต่อ", size=26, pad=22)
for x, title, sub in ((96, "Chat Bot ช่วยพนักงาน", "Plugin จาก Aiyara ถามข้อมูลได้ในแชต"),
                      (575, "Dashboard report", "รายงานยอดขาย ผลบริการ ผลแคมเปญ"),
                      (1054, "ระบบอื่นครบ loop", "การตลาด ขาย Pricing กฎหมาย")):
    node(s, x, 680, 450, 124, title, sub, WHITE)

# 3 AI CARE
s = page("AI CARE คุยกับลูกค้าก่อน", "Chat Bot ตอบเองได้ก็จบ ตอบไม่ได้ส่งต่อให้พนักงานที่ Workspace")
text(s, 96, 262, "ลูกค้าทักเข้ามาทาง", 22, MUTE, False)
for y, label in ((290, "LINE"), (400, "Browser"), (510, "ช่องทางอื่น")):
    node(s, 96, y, 280, 84, label, dot=PU)
    arrow(s, 384, y + 42, 452, y + 42, LINE)
card(s, 460, 290, 360, 304, BL, 28)
icon(s, "chat", 492, 322, 72)
text(s, 492, 462, "AI CARE", 46, WHITE)
text(s, 492, 506, "Chat Bot คุยกับลูกค้า", 24, WHITE, False)
text(s, 492, 544, "ตอบได้ จบที่ Chat Bot", 24, WHITE, False)
arrow(s, 828, 442, 1112, 442, LINE)
chip(s, 970, 380, 250, "ตอบลูกค้าไม่ได้")
card(s, 1120, 290, 384, 304, NAVY, 28)
icon(s, "desk", 1152, 322, 72)
text(s, 1152, 462, "D-Call Workspace", 36, WHITE)
text(s, 1152, 506, "พนักงานรับช่วงคุยต่อ", 24, WHITE, False)
text(s, 96, 720, "เรื่องที่ Chat Bot ตอบไม่ได้ ถึงมือพนักงานทันที", 34)

# 4 Workspace -> call log -> คำขอ
s = page("Workspace รับเรื่อง แล้วลงเป็นคำขอ", "รับข้อมูลลูกค้าและติดต่อกลับ จากโทรศัพท์และ AI CARE")
node(s, 96, 290, 270, 96, "โทรศัพท์", dot=CY)
node(s, 96, 434, 270, 96, "AI CARE", "ส่งต่อจาก Chat Bot", dot=PU)
for y in (338, 482):
    arrow(s, 374, y, 432, y, LINE)
card(s, 440, 260, 440, 300, BL, 28)
icon(s, "desk", 472, 284, 64)
text(s, 472, 394, "D-Call Workspace", 36, WHITE)
for j, line in enumerate(("รับข้อมูลลูกค้า", "ติดต่อกลับลูกค้า", "จบบทสนทนา ลง call log")):
    text(s, 472, 436 + 38 * j, line, 24, WHITE, False)
arrow(s, 888, 410, 1010, 410, LINE)
chip(s, 949, 350, 120, "call log")
card(s, 1018, 366, 190, 88, SOFT, 44)
text(s, 1113, 421, "mcp / api", 28, anchor="middle")
arrow(s, 1216, 410, 1272, 410, LINE)
card(s, 1280, 260, 224, 300, GR, 28)
icon(s, "req", 1310, 290, 64)
text(s, 1310, 430, "คำขอ", 50, WHITE)
text(s, 1310, 470, "CALL_LOG", 22, WHITE, False)
text(s, 96, 690, "วางสายแล้ว ระบบสร้างคำขอ CALL_LOG และเปิดให้ทันที", 34)

# 5 อีเมลผ่าน workflow
s = page("อีเมลเข้ามา workflow สร้างคำขอให้", "ลูกค้าส่งอีเมลแจ้ง Incident แล้ว Aiyara workflow ทำ 4 ขั้นนี้")
card(s, 96, 250, 1408, 430, WHITE, 36)
box(s, 138, 286, 20, 20, PI, MSO_SHAPE.OVAL)
text(s, 172, 306, "Aiyara workflow", 28)
for i, (color, fg, title, sub) in enumerate([
    ("CFE0FF", INK, "Read mail", "อ่านอีเมลที่ลูกค้าส่ง"), (MID, INK, "Check condition", "AI ตรวจเงื่อนไข\nเกิน 70% ไปต่อ"),
    (BL, WHITE, "Save logs", "บันทึก log"), (GR, WHITE, "Create request", "สร้าง Ticket\nตอบอีเมลลูกค้า"),
]):
    x = 136 + 338 * i
    card(s, x, 340, 300, 290, color, 28)
    text(s, x + 30, 430, str(i + 1), 80, fg, a=0.45)
    text(s, x + 30, 500, title, 32, fg)
    text(s, x + 30, 544, sub, 22, fg, False)
    if i < 3:
        arrow(s, x + 304, 485, x + 334, 485, LINE)
text(s, 96, 770, "อีเมลแจ้ง Incident กลายเป็นคำขอ พร้อม log ให้ตรวจย้อนได้", 34)

# 6 พนักงาน CRM ทำงานในคำขอ
s = page("พนักงาน CRM ทำงานในระบบคำขอ", "คำขอทุกใบเดินตาม process เห็นตลอดว่างานอยู่ที่ใคร ค้างที่ขั้นไหน")
lifecycle(s, 260)
text(s, 96, 560, "ส่งคำขอต่อให้พนักงานที่เกี่ยวข้องได้", 34)
node(s, 96, 600, 420, 130, "พนักงาน CRM", "รับเรื่อง ทำตาม process", BL, WHITE)
arrow(s, 524, 665, 582, 665, LINE)
node(s, 590, 600, 420, 130, "คำขอ", "ใบเดียวกัน ส่งต่อได้", GR, WHITE)
arrow(s, 1018, 665, 1076, 665, LINE)
node(s, 1084, 600, 420, 130, "พนักงานที่เกี่ยวข้อง", "รับงานต่อในระบบเดียวกัน")

# 7 Chat Bot ช่วยพนักงาน
s = page("Chat Bot ช่วยพนักงานหาคำตอบ", "Plugin จาก Aiyara ถามข้อมูลได้ในแชต ไม่ต้องเปิดหลายหน้า")
card(s, 96, 250, 700, 550, WHITE, 36)
box(s, 138, 286, 20, 20, PI, MSO_SHAPE.OVAL)
text(s, 172, 306, "Chat Bot", 28)
text(s, 300, 306, "Plugin จาก Aiyara", 22, MUTE, False)
for y, mine, t in ((350, True, "ลูกค้ารายนี้ใช้ product อะไรอยู่"), (450, False, "สรุป product ที่ลูกค้าใช้ให้ในแชต"),
                   (570, True, "service ของลูกค้าครอบคลุมอะไรบ้าง"), (670, False, "สรุปสิทธิ์บริการของลูกค้าให้")):
    w = 480
    x = 276 if mine else 136
    card(s, x, y, w, 72, BL if mine else SOFT, 36)
    text(s, x + 32, y + 46, t, 24, WHITE if mine else INK, False)
text(s, 880, 286, "พนักงานถามได้เรื่อง", 22, MUTE, False)
for y, title, sub in ((310, "ข้อมูลลูกค้า", "ทะเบียนลูกค้า ผู้ติดต่อ"), (474, "Product", "สินค้าที่ลูกค้าใช้อยู่"), (638, "Service", "สิทธิ์บริการ งานบริการ")):
    arrow(s, 804, y + 70, 872, y + 70, LINE)
    node(s, 880, y, 624, 140, title, sub, size=34)

# 8 Dashboard report (ภาพจำลอง ไม่มีตัวเลข)
s = page("Dashboard report", "ผู้บริหารเห็นผลงานจากข้อมูลชุดเดียวกับที่พนักงานทำงาน")
card(s, 96, 250, 1408, 540, WHITE, 36)
for i, title in enumerate(("รายงานยอดขาย", "รายงานผลบริการ", "ผลแคมเปญถึงรายได้")):
    x = 136 + 452 * i
    card(s, x, 290, 424, 460, "EEF4FF", 24)
    text(s, x + 30, 346, title, 28)
    arrow(s, x + 30, 700, x + 394, 700, "B7C6E6", 2, head=False)
for j, h in enumerate((120, 170, 140, 220, 190, 270)):  # ยอดขาย: แท่ง
    box(s, 176 + 58 * j, 700 - h, 38, h, BL if j == 5 else MID, MSO_SHAPE.ROUNDED_RECTANGLE, adj=0.2)
ring = s.shapes.add_shape(MSO_SHAPE.DONUT, px(630), px(400), px(230), px(230))  # ผลบริการ: วง + แถบ
ring.adjustments[0] = 0.22
paint(ring, BL)
arc = s.shapes.add_shape(MSO_SHAPE.BLOCK_ARC, px(630), px(400), px(230), px(230))
arc.adjustments[0], arc.adjustments[1], arc.adjustments[2] = 200, 290, 0.22
paint(arc, CY)
for j, w in enumerate((90, 60, 40)):
    box(s, 890, 440 + 56 * j, w, 22, (BL, CY, MID)[j], MSO_SHAPE.ROUNDED_RECTANGLE, adj=0.5)
pts = [(1076, 640), (1140, 590), (1204, 610), (1268, 520), (1332, 540), (1396, 430)]  # แคมเปญ: เส้น
for (x1, y1), (x2, y2) in zip(pts, pts[1:]):
    arrow(s, x1, y1, x2, y2, BL, 5, head=False)
for x, y in pts:
    box(s, x - 9, y - 9, 18, 18, CY, MSO_SHAPE.OVAL)
text(s, 96, 840, "ภาพตัวอย่างหน้าจอ ดูตัวเลขจริงได้ที่บูธ", 22, MUTE, False)

# 9 ระบบครบ loop — ชื่อกลุ่มและจำนวนเมนูจาก crm-feature-tree.md
s = page("ไม่ได้มีแค่งานบริการ ระบบครบทั้ง loop", "ตั้งแต่หาลูกค้า ขาย ทำสัญญา ส่งมอบ จนดูแลหลังการขาย")
top = [("การตลาด (MACOM)", "5 เมนู แคมเปญ กวาด Lead"), ("ลูกค้าและการขาย", "13 เมนู Lead ถึงใบสั่งขาย"),
       ("Pre-Sales", "Requirement TOR BOQ"), ("Pricing", "6 เมนู ราคา Markup กำไร")]
bottom = [("รายงาน", "ยอดขาย ผลบริการ"), ("บริการหลังการขาย", "13 เมนู รับงานจนปิด"),
          ("งานส่งมอบ", "ส่งต่อจากฝ่ายขาย"), ("ฝ่ายกฎหมาย", "4 เมนู สัญญา ลงนาม")]
for i in range(4):
    x = 96 + 368 * i
    node(s, x, 270, 304, 136, *top[i], size=28, pad=26)
    node(s, x, 590, 304, 136, *bottom[i], fill=BL if i == 1 else SOFT, fg=WHITE if i == 1 else INK, size=28, pad=26)
    if i < 3:
        arrow(s, x + 312, 338, x + 360, 338, BL)
        arrow(s, x + 360, 658, x + 312, 658, BL)
arrow(s, 1352, 414, 1352, 582, BL)
arrow(s, 248, 582, 248, 414, BL)
text(s, 800, 510, "ข้อมูลลูกค้าชุดเดียว ใช้ต่อกันทั้งวงจร", 36, anchor="middle")

# 10 ปิดท้าย
s = new_slide()
s.background.fill.solid()
s.background.fill.fore_color.rgb = rgb(BG)
ring = s.shapes.add_shape(MSO_SHAPE.DONUT, px(78), px(168), px(504), px(504))
ring.adjustments[0] = 64 / 504
gradient(ring)
gradient(s.shapes.add_shape(MSO_SHAPE.RECTANGLE, px(330), px(608), px(1270), px(64)))
text(s, 640, 300, "ขอดูระบบจริง", 104)
text(s, 640, 445, "ได้ที่บูธนี้", 104, BL)
text(s, 640, 520, "ต่อถึงกันเป็นเส้นเดียว", 32, MUTE, False)
for i, (dot, label) in enumerate(((CY, "โทรศัพท์"), (PU, "AI CARE"), (YE, "อีเมล"), (GR, "คำขอ"))):
    node(s, 640 + 226 * i, 610, 196, 60, label, fill=WHITE, dot=dot, size=26, r=30, pad=26)
icon(s, "logo", 96, 740, 90)
text(s, 206, 806, "D CRM", 54)

# LibreOffice still draws the theme shadow from effectRef even with an empty effectLst
for slide in prs.slides:
    for ref in slide._element.iter(qn("a:effectRef")):
        ref.set("idx", "0")
assert len(prs.slides) == 10, len(prs.slides)
prs.save(OUT)
print("saved", OUT, len(prs.slides), "slides")
