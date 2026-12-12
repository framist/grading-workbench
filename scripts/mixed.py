"""Render five original high-school exercises and the matching practice reviews.

Use the Windows fonts below, Pillow and ReportLab. Square brackets in an
equation denote a stacked fraction. Every mark refers to the resulting
student transcript and the actual bounds of the glyphs on the paper.
"""
import hashlib
import io
import json
import math
import os
import random
import re
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from reportlab import rl_config
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

OUT = Path(__file__).resolve().parents[1] / "public" / "demo"
FONTS = Path(os.getenv("DEMO_FONTS", "C:/Windows/Fonts"))
W, H, S = 1240, 1754, 2
LEFT, RIGHT = 88, 1152
INK, PEN, GRAY = "#18191b", "#1b2942", "#61656a"

SHEETS = [
    dict(subject="数学", number=16, title="椭圆与直线",
         material=[
             "已知椭圆 C：[x²/a²] + [y²/b²] = 1（a > b > 0）的右焦点为 F(1, 0)，",
             "且点 B(0, √3) 在 C 上。过点 P(0, 1) 的直线 l：y = kx + 1",
             "与 C 交于 M，N 两点，O 为坐标原点。",
         ],
         questions=[
             "求 C 的标准方程。",
             "若线段 MN 的中点的横坐标为 −[1/2]，求 k 的值。",
             "在（2）的条件下，求 △OMN 的面积。",
         ],
         answer=[
             "（1） b = √3， c = 1   ⇒   a² = b² + c² = 4",
             "       ∴ C：[x²/4] + [y²/3] = 1",
             "（2） 3x² + 4(kx + 1)² = 12",
             "       (3 + 4k²)x² + 8kx − 8 = 0",
             "       x₁ + x₂ = [−8k/3 + 4k²] = −1",
             "       4k² − 8k + 3 = 0    ⇒    k = [1/2]， [3/2]",
             "（3） x₁x₂ = [−8/3 + 4k²]， S = [1/2]|x₁y₂ − x₂y₁| = [1/2]|x₁ − x₂|",
             "       (x₁ − x₂)² = (x₁ + x₂)² − 2x₁x₂",
             "       k = [1/2]， S = [√5/2]          k = [3/2]， S = [√21/6]",
             "答：△OMN 的面积为 [√5/2] 或 [√21/6]。",
         ],
         points=[4, 4, 2],
         reasons=["焦点和短轴端点都用对了，标准方程正确。",
                  "由中点横坐标得到两根之和为 −1，求出两个符合条件的斜率。",
                  "根的积和面积公式正确。把根差的平方展开时少减了两倍根的积，两个面积都受影响。"],
         marks=[
             (8, "2x₁x₂", "underline", "4x₁x₂", "把 (x₁ + x₂)² 展开，原本就有一项 2x₁x₂。要得到根差的平方，需减去 4x₁x₂。"),
             (6, "4k² − 8k + 3 = 0", "praise", "", "用中点的横坐标列方程，保留了两种斜率。"),
             (7, "|x₁ − x₂|", "praise", "", "代入直线方程后，含 k 的两项恰好抵消。"),
             (9, "√5/2", "circle", "", "k = 1/2 时，交点的横坐标为 1 和 −2，面积为 3/2。"),
             (9, "√21/6", "note", "再算根的积", "k = 3/2 时，两根的积是 −2/3，代入正确的根差公式。"),
             (10, "√5/2", "underline", "3/2", "用横坐标之差的绝对值除以 2。"),
             (10, "√21/6", "underline", "√33/6", "根差的平方为 1 + 8/3，第二种面积为 √33/6。"),
         ],
         comment="两种斜率都找全了，面积也化成了横坐标之差的一半。把和的平方与差的平方分别展开，比较交叉项，再用第一组的两个整数根检验。"),
    dict(subject="语文", number=9, title="渡口的灯",
         material=[
             "　　撤渡那天，爷爷把船交了，独留下桅杆上那盏风灯。临走，他又折回去，",
             "把售票窗下那块“末班六点”的木牌摘了，翻了个面，钉回原处。",
             "　　桥头的路灯雪亮。我说：“往后您可不用摸黑送最后一趟了。”爷爷没",
             "吭声，蹲下去，把风灯挂在木牌底下。那圈光，刚够罩住豁了口的三级石阶。",
             "　　六点过了，末班车靠站。几个背书包的孩子从桥头抄近路下来。一双小",
             "白鞋在光圈外顿了顿，往旁边挪了半步。爷爷站起来，拍了拍裤腿上的土。",
             "　　第二天，我在木牌的背面写了四个字。爷爷眯眼看了看，把灯往上提了",
             "一寸，恰好照亮那行字。",
         ],
         questions=[
             "小说两次写到“六点”，分别有什么含义？请简要说明。",
             "文中画线的句子是怎样表现爷爷的用心的？请简要分析。",
             "小说结尾没有点明木牌上写的是哪四个字。这样处理有何好处？",
         ],
         answer=[
             "（1）①第一次指渡船末班的时间，交代爷爷原来的工作。",
             "②第二次是末班车到站的时间，孩子们正好从这儿经过。",
             "（2）①用借代，以小白鞋代指放学的孩子，写得很形象。",
             "②“顿了顿”“挪了半步”写孩子看见缺口后绕开石阶，",
             "从侧面表现出爷爷为过路人着想的形象。",
             "（3）①设置悬念，为下文揭晓木牌上的字作铺垫。",
             "②留给读者想象的空间。如写的是“当心台阶”，",
             "就和前面石阶上有缺口相照应。",
             "③首尾呼应，深化了文章的中心思想。",
         ],
         points=[4, 4, 2],
         reasons=["说清了末班渡船与末班车两个时间点，联系了爷爷的工作和孩子的行程。",
                  "从借代和动作细节入手，说明孩子避开缺口如何侧面表现爷爷对行人的关心。",
                  "能结合石阶推测字的内容，指出留白的作用。结尾没有下文，首尾呼应的具体含义也未展开。"],
         marks=[
             (5, "表现出", "underline", "刻画了", "与“形象”搭配时用“刻画了”，也可以说“表现出爷爷对过路人的关心”。"),
             (4, "“顿了顿”“挪了半步”", "praise", "", "从鞋子的动作看出孩子发现了石阶上的缺口，灯的作用便写出来了。"),
             (6, "为下文揭晓", "circle", "", "小说已经结束，读者始终没有看到这四个字。"),
             (7, "当心台阶", "praise", "", "这个推想能在上文找到依据，其他贴合情境的理解也可以。"),
             (9, "中心思想", "note", "谁接过了这份心意？", "联系“我”写字、爷爷提灯的动作，把抽象的主题写具体。"),
         ],
         comment="你从小白鞋的动作读出了灯的用处。结尾的字没有揭晓，读者却能从爷爷把灯提高一寸猜到他的态度。再想想，“我”从说笑到动笔，发生了什么变化？"),
    dict(subject="物理", number=15, title="滑块与组合轨道",
         material=[
             "如图，竖直面内固定的光滑四分之一圆弧轨道 AB",
             "与粗糙水平轨道 BC 在 B 点相切。半径 R = 1.25 m，",
             "BC 长 L = 2.0 m，C 点距水平地面的高度 h = 1.8 m。",
             "质量 m = 0.50 kg 的小滑块从 A 点由静止释放，沿轨道",
             "滑至 C 点后水平飞出。滑块与 BC 间的动摩擦因数",
             "μ = 0.40，取 g = 10 m/s²。滑块视为质点，不计空气阻力。",
         ],
         questions=[
             "求滑块经过 B 点时的速度大小及此时圆弧轨道对滑块的支持力大小。",
             "求滑块到达 C 点时的速度大小。",
             "求滑块落地点与 C 点之间的水平距离。",
         ],
         answer=[
             "（1） mgR = [1/2]mvB²",
             "       vB = √(2gR) = 5 m/s",
             "       N = m[vB²/R] = 0.5 × [25/1.25] = 10 N",
             "（2） −μmgL = [1/2]mvC² − [1/2]mvB²",
             "       vC² = 25 − 2 × 0.4 × 10 × 2 = 9",
             "       vC = 3 m/s",
             "（3） h = [1/2]gt²   ⇒   t = √(2h/g) = 0.6 s",
             "       x = vBt = 5 × 0.6 = 3 m",
             "答：滑块落地点到 C 点的水平距离为 3 m。",
         ],
         points=[2, 4, 2],
         reasons=["由机械能守恒求得 5 m/s。向心力应由支持力和重力的合力提供，支持力少算了 5 N。",
                  "摩擦力做负功，动能定理列式正确，离开平台的速度为 3 m/s。",
                  "竖直方向求得飞行时间 0.6 s。水平方向误用了 B 点的速度，水平距离应为 1.8 m。"],
         marks=[
             (3, "N =", "underline", "N − mg =", "在 B 点，指向圆心为正方向，重力与支持力方向相反。"),
             (3, "10 N", "circle", "", "10 N 是合力大小。圆弧轨道的支持力应为 10 + 5 = 15 N。"),
             (4, "−μmgL", "praise", "", "正确判断了摩擦力做负功，动能随之减小。"),
             (8, "vBt", "underline", "vCt", "从 C 点飞出，平抛的水平初速度是 3 m/s。"),
             (9, "3 m", "underline", "1.8 m", "用 C 点速度乘飞行时间，3 × 0.6 = 1.8 m。"),
         ],
         comment="第（2）问的动能定理用得准确。回看 B 点的受力图，沿半径方向把重力也算进去。平抛从 C 点开始，用刚求出的离轨速度和飞行时间计算水平距离。"),
    dict(subject="历史", number=17, title="晚清新式教育",
         material=[
             "材料一　1878 年，张焕纶等在上海创办正蒙书院，办学经费来自当地乡绅捐助。",
             "书院以学生的国文程度编班，升班也看国文成绩。学生除研读儒家经典外，还学",
             "习数学、格致、英法文，参加击球、投壶等活动。",
             "——据《新学记：近代的小学教育》整理",
             "材料二　截至 1911 年，长沙创办的 12 所中学中有 11 所为私立。新式学堂分班",
             "授课，在国学之外开设数理化、体育等课程。明德、周南等校还办了速成师范",
             "班，毕业生回到省内各地办学。",
             "——据陶旅枫《清末民初时期长沙的教育》整理",
         ],
         questions=[
             "根据材料一、二，概括两地新式学校办学的共同特点。",
             "根据材料并结合所学知识，简析晚清新式教育兴起和发展的历史背景。",
             "根据材料二并结合所学知识，说明长沙兴办新式学堂的影响。",
         ],
         answer=[
             "（1）①民间力量参与办学。②都实行分班教学。",
             "③课程中西结合，重视自然科学和体育。",
             "（2）①列强侵略，民族危机加深，兴起教育救国思潮。",
             "②洋务运动中创办近代企业，需要大量新式人才。",
             "③戊戌变法废除了科举，促进了新式学堂的发展。",
             "（3）①培养了师资，有利于新式教育由长沙向全省推广。",
             "②传播西学，促进思想解放。",
             "③改变了官府垄断办学的局面，实现了教育普及。",
         ],
         points=[4, 3, 3],
         reasons=["能从办学力量、教学组织和课程内容三个方面概括共同点。",
                  "民族危机和洋务运动的人才需求分析正确。废除科举发生在清末新政期间。",
                  "从师资流动和西学传播说明了影响。传统办学也有私塾，现有材料不能证明教育已经普及。"],
         marks=[
             (2, "课程中西结合", "praise", "", "两地都保留传统课程，同时开设近代科学课程。"),
             (5, "戊戌变法", "underline", "清末新政期间", "戊戌变法涉及改革科举，清廷于 1905 年下诏停止科举。"),
             (6, "由长沙向全省推广", "praise", "", "把师范班毕业生的去向与新式教育的扩展联系起来了。"),
             (8, "官府垄断办学", "circle", "", "晚清以前已有私塾和民间书院，不能说办学一直由官府垄断。"),
             (8, "实现了教育普及", "underline", "拓宽了求学渠道", "学校数量和性质不能说明适龄人口的入学比例。"),
         ],
         comment="第（1）问把两则材料归纳成了共同特点。再把改革科举与废除科举放回时间线上区分。第（3）问如要证明教育普及，还需要哪些入学人数或比例方面的资料？"),
    dict(subject="地理", number=37, title="城镇化与流域水文",
         material=[
             "　　甲、乙两河在某镇上游汇合。近年甲河流域大量耕地转为建设用地，雨水管",
             "网逐步完善。乙河流域土地利用变化很小。下表为同一场暴雨在甲河流域开发",
             "前、后两种情景下，两河汇合前断面的模拟流量。相邻时刻间流量均匀变化。",
         ],
         questions=[
             "指出开发后甲河洪峰流量和峰现时间的变化。",
             "从产流和汇流两方面分析甲河上述变化的原因。",
             "不计河道调蓄，比较两种情景下汇合处的洪峰流量，并说明原因。",
         ],
         answer=[
             "（1）①洪峰流量由 40 增至 64 m³/s。",
             "②出现时间由第 3 小时末提前到第 2 小时末。",
             "（2）①路面硬化，下渗减少，地表径流增多，",
             "流入甲河的水量增加。",
             "②排水管网完善，城区不易积水。",
             "（3）①开发前为 40 + 60 = 100 m³/s，",
             "开发后为 64 + 60 = 124 m³/s。",
             "②乙河的洪峰流量没变，甲河增加了 24 m³/s，",
             "所以汇合处洪峰流量也增加了 24 m³/s。",
         ],
         points=[4, 2, 2],
         reasons=["峰值及两个峰现时刻都与表格一致。",
                  "说明了硬化地面如何增加产流。还应解释管网缩短汇流时间，使雨水更快集中入河。",
                  "开发后洪峰流量和变化方向正确。开发前两河错峰，需比较同时刻的流量之和，增量为 40 m³/s。"],
         marks=[
             (2, "提前到第 2 小时末", "praise", "", "既指出了方向，也读出了具体的峰现时间。"),
             (5, "城区不易积水", "underline", "汇流时间缩短", "把管网的作用继续推到河流，解释为什么更早出现洪峰。"),
             (6, "40 + 60", "circle", "", "甲河的 40 出现在第 3 小时末，乙河的 60 出现在第 2 小时末。两数不能直接相加。"),
             (6, "100 m³/s", "underline", "84 m³/s", "开发前第 2 小时末为 24 + 60 = 84，第 3 小时末为 40 + 38 = 78。"),
             (9, "24 m³/s", "underline", "40 m³/s", "开发后两河同时达峰。汇合处洪峰增加了 124 − 84 = 40 m³/s。"),
         ],
         comment="你已读出甲河洪峰提前了一个小时。试在表下添一行，逐列相加后再找最大值。比较两河从错峰到同时达峰的变化，就能解释汇合处洪峰为何增加得更多。"),
]


@lru_cache(None)
def font(name, size):
    return ImageFont.truetype(str(FONTS / name), size * S)


def region(x, y, x2, y2):
    return {k: round(v / scale, 5) for k, v, scale in
            (("x", x, W), ("y", y, H), ("x2", x2, W), ("y2", y2, H))}


def fraction_text(match):
    numerator, denominator = match[1].split("/")
    if " " in denominator:
        denominator = "(" + denominator + ")"
    return numerator + "/" + denominator


def plain(value):
    return re.sub(r"\[([^\]]+)\]", fraction_text, value)
class Paper:
    def __init__(self, index):
        self.image = Image.new("RGB", (W*S, H*S), "white")
        self.draw = ImageDraw.Draw(self.image)
        self.rng = random.Random(236 + index)

    def text(self, x, y, value, size=26, face="simsun.ttc", color=INK, anchor="lm"):
        pt = (x*S, y*S)
        if self.draw.textbbox(pt, value, font=font(face, size), anchor=anchor)[2] > (RIGHT+3)*S:
            raise ValueError(value)
        self.draw.text(pt, value, font=font(face, size), anchor=anchor, fill=color)

    def line(self, x, y, x2, y2, color=INK, width=1):
        self.draw.line((x*S, y*S, x2*S, y2*S), fill=color, width=round(width*S))

    def arrow(self, x, y, x2, y2, color=INK):
        self.line(x, y, x2, y2, color, 1.6)
        angle = math.atan2(y2-y, x2-x)
        for a in (angle-.36, angle+.36):
            self.line(x2, y2, x2-10*math.cos(a), y2-10*math.sin(a), color, 1.6)

    def rectangle(self, x, y, x2, y2, color=INK):
        self.draw.rectangle((x*S, y*S, x2*S, y2*S), outline=color, width=S)

    def run(self, value, size, hand):
        # Return positioned glyphs relative to the visual centre of the line.
        glyphs = []
        x = 0
        for i, char in enumerate(value):
            dy = 0
            height = size
            if char in "₁₂²³" or (char in "BC" and i and value[i-1] == "v"):
                dy = -.38*size if char in "²³" else .26*size
                char = char.translate(str.maketrans("₁₂²³", "1223"))
                height = round(size*.68)
            if char.isascii() and char.isalnum():
                face = "Inkfree.ttf" if hand else "timesi.ttf" if char.isalpha() else "times.ttf"
            elif char in "=+−×|/()√∴⇒μ△ ":
                face = "seguisym.ttf" if char in "∴⇒△" else "times.ttf"
            else:
                face = "simkai.ttf" if hand else "simsun.ttc"
            if hand:
                height += self.rng.randrange(-1, 2)
                dy += self.rng.uniform(-1.6, 1.6)
            f = font(face, height)
            width = f.getlength(char) / S
            if hand and char not in " 　":
                width *= self.rng.uniform(.96, 1.03)
            glyphs.append((x, dy, char, f, width))
            x += width
        return glyphs, x

    def paint(self, x, y, glyphs, color):
        boxes = []
        for dx, dy, char, f, width in glyphs:
            pos = ((x+dx)*S, (y+dy)*S)
            self.draw.text(pos, char, font=f, fill=color, anchor="lm")
            _, top, _, bottom = self.draw.textbbox(pos, char, font=f, anchor="lm")
            boxes.append((x+dx, top/S, x+dx+width, bottom/S))
        return boxes

    def typeset(self, x, y, value, size=27, hand=False):
        boxes = []
        color = PEN if hand else INK
        for part in re.split(r"(\[[^\]]+\])", value):
            if not part.startswith("["):
                glyphs, width = self.run(part, size, hand)
                boxes.extend(self.paint(x, y, glyphs, color))
            else:
                num, den = [self.run(s, round(size*.84), hand) for s in part[1:-1].split("/")]
                width = max(num[1], den[1])+10
                for (glyphs, length), sign in ((num, -1), (den, 1)):
                    self.paint(x+(width-length)/2, y+sign*size*.47, glyphs, color)
                self.line(x+2, y, x+width-2, y, color, 1.6)
                boxes.extend([(x, y-size*.86, x+width, y+size*.86)] * len(plain(part)))
            x += width
        if x > RIGHT+2 or len(boxes) != len(plain(value)):
            raise ValueError(f"{x:.0f} {value}")
        return boxes

    def ellipse(self):
        cx, cy, scale = 964, 347, 56
        radius = scale*math.sqrt(3)
        self.draw.ellipse(((cx-2*scale)*S, (cy-radius)*S, (cx+2*scale)*S,
                           (cy+radius)*S), outline=INK, width=3)
        self.arrow(cx-157, cy, cx+171, cy)
        self.arrow(cx, cy+132, cx, cy-136)
        # A generic chord, independent of the two special slopes in part (2).
        k = -.32
        self.line(cx-168, cy-scale+168*k, cx+154, cy-scale-158*k, INK, 1.6)
        for sign, name in [(-1, "M"), (1, "N")]:
            dx = scale*(-8*k+sign*math.sqrt(96+192*k**2))/(6+8*k**2)
            x, y = cx+dx, cy-scale-k*dx
            self.draw.circle((x*S, y*S), 3*S, fill=INK)
            self.text(x+sign*16, y-20, name, 22, "timesi.ttf", anchor="mm")
        for dx, dy, name in [(-17, 15, "O"), (-14, -40, "P"), (56, 15, "F"),
                             (14, -111, "B"), (165, 16, "x"), (-14, -131, "y"), (147, -28, "l")]:
            self.text(cx+dx, cy+dy, name, 22, "timesi.ttf", anchor="mm")
        self.draw.circle(((cx+scale)*S, cy*S), 3*S, fill=INK)

    def track(self):
        x, y, r = 892, 226, 91
        base, edge, floor = y+r, 1038, 448
        self.draw.arc(((x-r)*S, (y-r)*S, (x+r)*S, (y+r)*S), 90, 180, fill=INK, width=5)
        self.line(x, base, edge, base, width=2.5)
        for i in range(x+8, edge, 9):
            self.line(i, base, i-7, base+8)
        for i in range(0, r, 8):
            self.line(x-i, y, x-i-4, y, GRAY)
            self.line(x, y+i, x, y+i+4, GRAY)
        self.rectangle(x-r+2, y-10, x-r+20, y+8)
        self.line(785, floor, 1145, floor, width=2)
        for i in range(792, 1146, 12):
            self.line(i, floor, i-8, floor+8)
        self.line(edge, base, edge, floor)
        self.arrow(edge+26, 369, edge+26, base+2)
        self.arrow(edge+26, 394, edge+26, floor-2)
        self.line(edge+8, base, edge+39, base)
        for u, v, name in [(793, 207, "A"), (x, base+24, "B"), (edge, base-18, "C"),
                           (x+14, y-9, "O"), (x+15, y+46, "R"), (edge+26, 382, "h"),
                           ((x+edge)/2, base+24, "L")]:
            self.text(u, v, name, 22, "timesi.ttf", anchor="mm")

    def flows(self):
        rows = [("距降雨开始时间 / h", 0, 1, 2, 3, 4, 5, 6),
                ("甲河（开发前）", 5, 10, 24, 40, 32, 20, 12),
                ("甲河（开发后）", 5, 32, 64, 42, 24, 14, 9),
                ("乙河（两种情景）", 8, 25, 60, 38, 25, 16, 10)]
        edges = [123] + [417+100*i for i in range(8)]
        self.text(620, 366, "表　两河汇合前断面的流量（m³/s）", 24, "msyh.ttc", anchor="mm")
        for i, row in enumerate(rows):
            for j, cell in enumerate(row):
                self.text((edges[j]+edges[j+1])/2, 410+i*39, str(cell), 24,
                          "simsun.ttc" if j == 0 else "times.ttf", anchor="mm")
        for x in edges:
            self.line(x, 390, x, 546)
        for j in range(5):
            self.line(edges[0], 390+j*39, edges[-1], 390+j*39, width=2 if j in (0, 4) else 1)

    def print_task(self, sheet):
        subject = sheet["subject"]
        self.text(LEFT, 76, "高中学科综合练习", 24, "simhei.ttf", GRAY)
        self.text(LEFT, 138, subject[0]+"  "+subject[1], 47, "simhei.ttf")
        self.text(253, 138, "非选择题", 28, "simsun.ttc")
        self.text(867, 122, "得分", 26, "simhei.ttf")
        self.rectangle(956, 74, RIGHT, 164)
        self.line(LEFT, 187, RIGHT, 187, width=2)
        stem = {"语文": "阅读下面的小说，完成下列小题。", "历史": "阅读材料，完成下列要求。",
                "地理": "阅读图文材料，完成下列要求。"}.get(subject, "")
        self.text(LEFT, 225, f"{sheet['number']}．（本题满分 12 分）{stem}", 27, "simhei.ttf")
        if subject == "数学":
            self.ellipse()
            for i, row in enumerate(sheet["material"]):
                self.typeset(LEFT, 292+62*i, row, 26)
        elif subject == "物理":
            self.track()
            for i, row in enumerate(sheet["material"]):
                self.typeset(LEFT, 272+40*i, row, 25)
        elif subject == "地理":
            for i, row in enumerate(sheet["material"]):
                self.text(LEFT, 265+i*36, row, 26)
            self.flows()
        else:
            if subject == "语文":
                self.text(620, 268, sheet["title"], 30, "simhei.ttf", anchor="mm")
            for i, row in enumerate(sheet["material"]):
                y = 309+i*36 if subject == "语文" else 272+i*39
                if row.startswith("——"):
                    self.text(RIGHT, y, row, 23, anchor="rm")
                else:
                    self.text(LEFT, y, row)
                if subject == "语文" and i in (4, 5):
                    start = row.index("一双") if i == 4 else 0
                    end = len(row) if i == 4 else row.index("。")+1
                    self.line(LEFT+start*26, y+16, LEFT+end*26, y+16)
        first, step = {"数学": (477, 55), "语文": (610, 41), "物理": (524, 45),
                       "历史": (591, 42), "地理": (590, 43)}[subject]
        for n, question in enumerate(sheet["questions"], 1):
            y = first+(n-1)*step
            self.typeset(LEFT, y, f"（{n}）{question}", 26)
            self.text(RIGHT, y, "（4 分）", 25, anchor="rm")
        return first+2*step+44

    def fill(self, sheet):
        top = self.print_task(sheet)
        subject = sheet["subject"]
        science = subject in ("数学", "物理")
        self.rectangle(LEFT, top, RIGHT, 1625, GRAY)
        self.text(LEFT+18, top+25, "答题区", 20, "simhei.ttf", GRAY)
        positions = []
        start = top+70
        step = (1410-start)/(len(sheet["answer"])-1)
        for row, value in enumerate(sheet["answer"]):
            y = round(start+row*step)
            x = LEFT+self.rng.randrange(18, 28)
            if not science:
                self.line(LEFT+12, y+23, RIGHT-12, y+23, "#c1c3c5")
                if not value.startswith("（"):
                    x += 48
            boxes = self.typeset(x, y, value, 37 if science else 33, hand=True)
            positions.append(boxes)
        if subject == "物理":
            # The student drew both forces, but left out the weight in the equation.
            x, y = 964, start+step
            self.arrow(x, y, x, y-78, PEN)
            self.arrow(x, y, x, y+54, PEN)
            self.draw.circle((x*S, y*S), 5*S, fill=PEN)
            self.typeset(x+14, y-67, "N", 29, hand=True)
            self.typeset(x+14, y+45, "mg", 29, hand=True)
        self.text(LEFT, 1674, "高中五科练习　·　原创模拟题及模拟作答", 20, color=GRAY)
        self.text(RIGHT, 1674, f"第 {SHEETS.index(sheet)+1} 页　共 {len(SHEETS)} 页", 20, color=GRAY, anchor="rm")
        return self.image.resize((1860, 2631), Image.Resampling.LANCZOS), positions


def review(index, sheet, positions):
    answers = [plain(row) for row in sheet["answer"]]
    marks = []
    for row, quote, kind, label, reason in sheet["marks"]:
        line = answers[row-1]
        if line.count(quote) != 1:
            raise ValueError(quote)
        start = line.index(quote)
        boxes = positions[row-1][start:start+len(quote)]
        left, right = boxes[0][0], boxes[-1][2]
        top, bottom = min(b[1] for b in boxes), max(b[3] for b in boxes)
        box = region(left, bottom+4, right, bottom+4)
        if kind == "circle":
            box = region(left-8, top-6, right+8, bottom+6)
        if kind == "note":
            x = max(780, positions[row-1][-1][2]+14)
            box = region(x, (top+bottom)/2-22, RIGHT-6, (top+bottom)/2+20)
        mark = dict(id=f"practice-{index+1}-{len(marks)+1}", kind=kind, **box,
                    sourceBox=region(left, top, right, bottom), excerpt=quote, label=label, note=reason)
        if kind == "underline":
            half = sum(6 if ord(char) < 128 else 11 for char in label)
            center = max(LEFT+half, min(RIGHT-half, (left+right)/2))
            # The last math line has a row of stacked fractions directly above it.
            below = sheet["subject"] == "数学" and row == len(answers)
            y = bottom+8 if below else top-29
            mark["labelLocation"] = dict(side="below" if below else "above", fontSize=10,
                                         **region(center-half, y, center+half, y+25))
        marks.append(mark)
    comment_top = 1490 if sheet["subject"] == "数学" else 1465
    marks.append(dict(id="page-comment", kind="comment", label=sheet["comment"],
                      excerpt="", note="", **region(111, comment_top, 1129, 1614)))
    questions = " ".join(f"（{i}）{plain(q)}" for i, q in enumerate(sheet["questions"], 1))
    return dict(sourceIndex=index, reference=sheet["subject"], time="", question=questions,
                score=sum(sheet["points"]), scoreSpot=dict(x=.818, y=.057, scale=.85),
                marks=marks, transcript="\n".join(row.strip() for row in answers),
                points=sheet["points"], reasons=sheet["reasons"])


def main():
    rl_config.useA85 = False
    output = io.BytesIO()
    pdf = canvas.Canvas(output, pagesize=A4, pageCompression=1, invariant=1)
    pdf.setTitle("High School Practice - Five Subjects")
    pdf.setAuthor("Grading Workbench")
    pages = []
    for index, sheet in enumerate(SHEETS):
        image, positions = Paper(index).fill(sheet)
        pages.append(review(index, sheet, positions))
        jpeg = io.BytesIO()
        image.save(jpeg, format="JPEG", quality=93, optimize=True)
        pdf.drawImage(ImageReader(jpeg), 0, 0, width=A4[0], height=A4[1])
        pdf.showPage()
    pdf.save()
    data = output.getvalue()
    digest = hashlib.sha256(data).hexdigest()
    (OUT / "mixed.pdf").write_bytes(data)
    results = dict(version=1, sha256=digest, pages=pages)
    (OUT / "mixed-results.json").write_text(json.dumps(results, ensure_ascii=False, indent=2) + "\n",
                                            encoding="utf8", newline="\n")
    print(f"mixed.pdf SHA-256 for src/mixedSample.ts: {digest}")


if __name__ == "__main__":
    main()
