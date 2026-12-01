"""Generate the public, entirely synthetic practice scan and matching marks.
Requires pillow and reportlab plus the URW Base35 Z003 or PDF font fallback.
No student documents, services or model outputs are used.
"""
from pathlib import Path
import io
import json
import math
import random

from PIL import Image, ImageDraw, ImageFont, ImageFilter
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'public' / 'demo'
OUT.mkdir(parents=True, exist_ok=True)
DATA = [
    ('01', '14:25', 19, [
        'When I first joined the school garden, I thought it',
        'would be just another place to spend my Friday.',
        'But the work there teach me something I never',
        'found in a textbook. At first, our plants did',
        'not grow very well because we watered it every',
        'day, even after it had rained. Then our teacher',
        'asked us to look more carefully at the leaves.',
        'We noticed that some of them had turned yellow.',
        'After we changed our plan, the plants grew better.',
        'I think the most important lesson was not about',
        'plants at all. It was that a small mistake can',
        'become a useful question, if we are ready to ask.',
    ], [('teach','underline','主语为过去发生的经历，改为 taught。'), ('it every','circle','it → them，指代前面的 plants。'), ('useful question','note','结尾扣回主题，表达自然。')]),
    ('02', '14:28', 17, [
        'My school has a small garden behind the library.',
        'Last month our class decided to growing vegetables',
        'there. Everyone bring an old bottle to water them.',
        'I was in charge of the tomatoes. I kept a notebook',
        'where I wrote down how tall they were each week.',
        'One day I saw a flower on a tomato plant. It was',
        'tiny, but I ran to the classroom and told my friend.',
        'She said we should wait before picking anything.',
        'A few weeks later we shared our first tomato.',
        'I wanted to eat the whole thing, but I cut it in',
        'four pieces. From that day I knew working together',
        'was much more fun than doing everything alone.',
    ], [('growing','strike','decided to grow，不用 growing。'), ('bring','underline','叙述用过去时，将 bring 改成 brought。')]),
    ('03', '14:31', 22, [
        'I used to walk past the garden without noticing',
        'anything except the bright sunflowers by the gate.',
        'In October I helped a classmate build a new bed',
        'for herbs. She had measured the boards twice,',
        'but when we put them together one side was short.',
        'Instead of throwing the board away, we fitted it',
        'in the middle to divide the new bed into two parts.',
        'Now we grow mint on one side and thyme on the other.',
        'Every time I walk by, the two tidy rows remind me',
        'that changing a plan does not always mean giving up.',
        'Sometimes the thing that makes a plan difficult',
        'also makes the final result a little more interesting.',
    ], [('changing a plan','underline','从具体经历引出观点，衔接自然。'), ('final result','note','可以再补一个具体感官细节。')]),
    ('04', '14:33', 18, [
        'I was not sure whether to sign up for the garden',
        'club, because none of my friends was interested.',
        'On the first day it was cold and I feel nervous.',
        'The only job left was to sweep the path. A boy',
        'named Ben helped me carry the leaves to a corner.',
        'He told me the leaves would turn into compost.',
        'I had never thought about where soil came from.',
        'Now I go to the garden almost every Wednesday.',
        'I still sweep the path, but I also learn about',
        'seeds, insects, and tools I had never used before.',
        'Most importantly, I found that it is possible to',
        'feel at home somewhere even if you arrive alone.',
    ], [('feel','circle','时间状语 On the first day，改为 felt。'), ('somewhere','underline','结尾回应独自加入社团的开头。')]),
    ('05', '14:35', 20, [
        'On the last Friday of each month, we give away',
        'vegetables from our school garden. My first job',
        'was to made signs showing the names of the plants.',
        'I wrote the letters very slowly and drew a picture',
        'of each plant. A younger student stopped to look.',
        'He asked me whether the green tomatoes were apples.',
        'We cut one open so he could see the tiny seeds.',
        'The next month he brought his sister with him.',
        'This time he explained how to tell the plants apart.',
        'I had only meant to write some signs, but I had',
        'helped someone notice something new. That made',
        'all the time in the garden feel worthwhile.',
    ], [('made','strike','was to make，注意不定式。'), ('This time','underline','先后对照具体，好读。')]),
]
W, H = 1240, 1754
A4 = (595.2755906, 841.8897638)
FONTS = Path('/usr/share/fonts')
Z003 = FONTS/'opentype/urw-base35/Z003-MediumItalic.otf'
HAND = ImageFont.truetype(str(Z003 if Z003.exists() else FONTS/'truetype/liberation/LiberationSerif-Italic.ttf'), 58)
SANS = lambda size: ImageFont.truetype(str(FONTS/'truetype/dejavu/DejaVuSans.ttf'),size)
SERIF = lambda size: ImageFont.truetype(str(FONTS/'truetype/dejavu/DejaVuSerif.ttf'),size)
MONO = lambda size: ImageFont.truetype(str(FONTS/'truetype/dejavu/DejaVuSansMono.ttf'),size)
pdf = canvas.Canvas(str(OUT/'practice.pdf'), pagesize=A4, pageCompression=1, invariant=1)
pdf.setTitle('English Writing Practice - Synthetic Scans')
pdf.setAuthor('Essay Grader public practice fixture')
fixture = []
for i, (number, time, score, lines, specs) in enumerate(DATA):
    rnd = random.Random(713+i)
    grain = Image.effect_noise((W,H), 6).point(lambda x: min(255, round(243+x*.075)))
    page = grain.convert('RGB')
    p = ImageDraw.Draw(page)
    for x, y in [(85,88),(1154,88),(85,1654),(1154,1654)]:
        p.rectangle((x-7,y-7,x+7,y+7), fill='#323d42')
    p.text((106,104),'WRITING LAB   /   PRACTICE SERIES  01', font=MONO(22),fill='#404d53')
    p.text((100,155),'English Writing Practice', font=SERIF(51),fill='#1d2d36')
    p.text((106,231),'A Place to Learn', font=SERIF(32),fill='#37424a')
    p.line((106,286,1129,286),fill='#8c979a',width=2)
    p.text((106,318),f'PRACTICE SHEET  {number}     /     SYNTHETIC SAMPLE',font=MONO(23),fill='#49535a')
    p.text((106,371),'Describe a place where you learned something important.',font=SANS(22),fill='#475158')
    p.text((106,414),'Use a specific example and explain what you learned.',font=SANS(22),fill='#475158')
    p.rectangle((1000,136,1128,232),outline='#91a0a1',width=2)
    p.text((1028,237),'SCORE',font=MONO(19),fill='#536267')
    BASELINE, SPACE = 518, 77
    bounds = {}
    for j, line in enumerate(lines):
        baseline = BASELINE+j*SPACE
        p.line((106,baseline+11,1129,baseline+11), fill='#b2bbb9',width=2)
        x = 114+rnd.randint(0,11)
        units = HAND.getlength(line)
        stretch = min(1.04, 984 / units)
        char_x = []
        for k, c in enumerate(line):
            char_x.append(x)
            if c != ' ':
                letter = Image.new('RGBA',(92,105))
                ink = (28+rnd.randrange(12),39+rnd.randrange(14),50+rnd.randrange(15),rnd.randrange(213,255))
                ImageDraw.Draw(letter).text((16,73),c,anchor='ls',font=HAND,fill=ink)
                letter = letter.rotate(rnd.uniform(-6,6), resample=Image.Resampling.BICUBIC, center=(16,73))
                page.paste(letter,(round(x-16),round(baseline-75+2.8*math.sin(k*.25+j)+rnd.uniform(-2,2))),letter)
            x += HAND.getlength(c)*stretch+0.25
        char_x.append(x)
        for word, kind, explanation in specs:
            if word not in bounds and word in line:
                k = line.index(word)
                bounds[word] = (char_x[k], baseline, char_x[k+len(word)])
    p.line((106,1501,1129,1501),fill='#a2aaaa',width=2)
    p.text((106,1538),'FOR DEMONSTRATION ONLY   /   NO STUDENT DATA',font=MONO(20),fill='#526166')
    p.text((106,1607),f'LAB 26 / {number}',font=MONO(19),fill='#697278')
    p.text((1002,1607),f'{number} / 05',font=MONO(19),fill='#697278')
    page = page.filter(ImageFilter.GaussianBlur(.26))
    output = io.BytesIO()
    page.save(output,format='JPEG',quality=88,subsampling=1)
    output.seek(0)
    pdf.drawImage(ImageReader(output),0,0,width=A4[0],height=A4[1])
    pdf.showPage()
    marks = []
    for j,(word,kind,explanation) in enumerate(specs):
        x,y,end = bounds[word]
        if kind == 'note':
            x,y,end = 152,1442,1065
            yEnd = 1486
            label = ['Good ending!','', 'Nice detail here.'][i] if i < 3 else 'Well done!'
        elif kind == 'underline':
            y += 5
            yEnd = y
            label = ''
        elif kind == 'strike':
            y -= 16
            yEnd = y-6
            label = ''
        else:
            x-=8;end+=8;y-=44;yEnd=y+54;label=''
        marks.append({'id':f'demo-{number}-{j}','kind':kind,'x':round(x/W,6),'y':round(y/H,6),'x2':round(end/W,6),'y2':round(yEnd/H,6),'label':label,'note':explanation,'excerpt':word})
    fixture.append({'reference':f'LAB 26 / {number}','time':time,'score':score,'scoreSpot':{'x':.821,'y':.088},'marks':marks})
pdf.save()
(OUT/'results.json').write_text(json.dumps(fixture,ensure_ascii=False,indent=2)+'\n')
