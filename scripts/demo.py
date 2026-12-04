"""Build the five public samples from entirely fictional text and custom pen paths.
No real examination scans, names, words, handwriting or pixels are used.
Requires Pillow, ReportLab, NumPy, URW Base35, and Noto CJK.
Run from the repository with python3 scripts/demo.py.
"""
from pathlib import Path
import hashlib, io, json, math, random
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader

W, H = 1240, 1754
A4 = (595.2755906, 841.8897638)
OUT = Path(__file__).resolve().parents[1] / 'public' / 'demo' if Path(__file__).parent.name=='scripts' else Path(__file__).parent / 'demo'
OUT.mkdir(parents=True, exist_ok=True)
TITLE = 'A Place to Learn'
STARTERS = ('On Friday, the rain finally stopped.', 'When I came back on Monday, the small things looked different.')
PASSAGE = [
    'The school garden was no bigger than our classroom. From the gate I could see two wooden beds, a row of metal pails and a crooked sign. I had walked past the sign almost every day. Until that term, I had never thought to open the gate.',
    'One afternoon someone taped a list of small jobs to the library door. I always did projects that had clear instructions, and I hoped looking after plants would be the same. I took the last pencil on the ledge and wrote my initials beside the garden.',
    'The first week, I filled a notebook with neat measurements. On Monday I counted six leaves on a bean plant. On Wednesday there were still six. I put a little star beside the number because I was sure the next count would be different.',
    'Then it rained for three days. The path disappeared under a shallow brown puddle. I wanted to start again with new seeds, but the caretaker shook his head. “Before you change anything,” he said, “look closely at what you already have.”',
    'I slid my notebook into a pocket. Along the edge of the nearest bed I saw signs of several people’s work: a wooden label, a dry patch under a leaf and half a row of shallow holes. I wondered what the other volunteers had noticed, and whether they had written it down.'
]
TASK = 'Read the garden passage, then continue the story in about 150 words. Begin the first paragraph with “'+STARTERS[0]+'” and the second with “'+STARTERS[1]+'” Keep the narrator’s perspective and build on the events in the passage.\n\n' + '\n\n'.join(PASSAGE)

# Two continuations, target phrases from the exact synthetic text, and independent mock grading evidence.
DATA = [
  (19, [8,4,5,2], (
    'I had packed new seeds, but I set them aside and looked at the bean plant. The work there teach me something I had never read in a textbook. The roots had not dried out because we watered it every afternoon, even when the soil was wet. I asked another volunteer to dig a narrow channel across the path. A little stream found its way out.',
    'The bean plant had lifted one new leaf. I wrote down the number, then left room for a different kind of note. My partner had also drawn a map of where the puddle began. I kept both records together. It was not just a lesson about seeds. A small mistake can become a useful question if we are ready to ask.'),
    [('teach','underline','taught','过去叙述，teaches/teach 均不合适，应写 taught。'),
     ('it every','circle','','改成 them，明确指代复数 roots。'),
     ('question','note','Good ending!','结尾自然回应最初的观察。')],
    ['排水行动接续暴雨与管理员的提醒。','第一段解决积水，第二段由记录转入感悟。','teach 的时态和 it 的指代需要复核。','useful question 扣回观察这一中心。']),
  (17, [7,4,4,2], (
    'Our group decided to growing tomatoes on a raised bed where the soil stayed dry. Everyone bring a bottle to water them. I kept a notebook so I could find out how tall the plants were. Then a younger student saw a flower on a stem and asked whether it would be ready by Monday. I told him I did not know.',
    'He had left three paper labels in a tray near the gate. On one he had written the date. On another he had drawn our flower. I wanted to throw away the third because it was blank, but he asked if he could save it for the first tomato. I went inside and found a clean pencil. Now we could keep the record together.'),
    [('growing','strike','','decided to grow；不定式后面使用动词原形。'),
     ('bring','underline','brought','叙事时态是过去时，bring 改为 brought。')],
    ['用番茄和记录承接了原文，排水细节稍弱。','第二段前后连贯，结尾能收回记录。','两处动词形式影响准确性。','花和标签是具体细节。']),
  (22, [9,5,6,2], (
    'My first idea was to carry the whole wooden bed somewhere higher. A volunteer helped me measure the boards, but the wet wood was too heavy for both of us. We placed two flat stones next to the bed instead. Soon a beetle crossed them as if we had built a bridge just for it. I sketched the stones before I went home.',
    'There were footprints on the stones and no new puddle beside the bed. Someone had moved one stone closer to the gate so it was easier to reach. I added that change to my sketch. I had thought planning meant making other people follow a drawing. Now I saw that a drawing could grow in the same way a garden did.'),
    [('puddle','underline','','动作结果清楚，可保留。'),
     ('sketch','note','Nice detail here.','观察、示意图和后来调整形成呼应。')],
    ['木床、积水与观察相互照应。','时间顺序紧凑，结尾转变有铺垫。','此合成稿不预置核心语法错误。','石板与脚印提供了具体画面。']),
  (18, [8,4,4,2], (
    'The only job left was to sweep the path. I feel nervous when another volunteer offered to help. We moved the wet leaves to an empty crate. She told me the leaves would turn into compost and showed me where to leave a space for air. The crate looked just like a box of rubbish, so I did not know whether I believed her.',
    'A piece of cardboard on the crate explained what we were making. Under the sign, I saw a note asking someone to check whether the middle felt warm. It was my turn to try. I put on a glove and reached in. I had never thought a pile of wet leaves could be warm. I decided to sign up again.'),
    [('feel','circle','','时间为过去，改成 felt。'),
     ('again','underline','','收束加入志愿工作这一线索。')],
    ['扫湿叶及时接续雨后情节。','用纸箱和暖意引出决定，衔接正常。','I feel 与前后过去叙述不一致。','结尾朴素有效，动机可再展开。']),
  (20, [8,4,6,2], (
    'The rain had washed all the ink off the labels. My job was to made signs that would still be useful when the path got wet. I cut small rectangles from a broken seed tray and drew a picture of each plant. Before I finished, a younger student asked me whether an unripe tomato was a kind of apple.',
    'This time the same student stopped to show someone else his green tomato. He did not remember the name of the plant, but he compared the leaf with our picture and found the right bed. I laughed because it was the first time anyone had used one of my labels. On the way home I bought a pencil for the notebook.'),
    [('made','strike','','was to make，注意不定式。'),
     ('This time','underline','','前后对照清楚，推进情节。')],
    ['修标签这一行动与雨后情境相关。','第二段通过再次辨认完成对照。','was to made 中需用动词原形。','未熟番茄这一细节自然。'])
]

# Each glyph is an independently invented normalized pen path. y=0 is capital height,
# y=6 is the writing baseline; below 6 is descender. Curves are smoothed locally.
GLYPHS = {
'a':(5,'4,3 3,2 1,3 0,5 1,6 3,5 4,3 4,6 5,6'),'b':(5,'0,6 1,0 2,-.1 2,2 0,5 2,3 4,2.5 5,4 4,5.7 2,6 0,5.5'),
'c':(4.8,'4,3 3,2.5 1,3 0,5 1,6 4.6,5.5'),'d':(5,'4,3 3,2.6 1,3.2 0,5 1,6 3,5.5 4,3 5.2,-.5 4.7,3 4,6 5,5.8'),
'e':(5,'0,4.5 2.7,4.5 4.5,3.2 3.8,2.5 2,2.8 .4,4 .5,5.7 2,6.3 5,5.5'),'f':(4.2,'.3,8 .9,5.5 2,1.1 3,.1 4.9,.6;0,3 4,3'),
'g':(5,'4,3 2.8,2.5 1,3 0,5 1,6 3,5.6 4.4,2.6 3.8,5.8 3.1,8 1.3,8.9 .4,8 1.9,7.2 4.9,6'),
'h':(5.2,'0,6 1.2,.3 2.3,-.1 1.8,2.2 .3,5.7 2.8,2.8 4.4,3.2 4.1,5.7 5.1,6'),
'i':(2.8,'1.4,2.7 .8,5.4 1.3,6 2.8,5.6;2,1 2.1,1.12'),'j':(3.3,'2.3,2.8 1.9,5.6 1.3,8.3 .3,8.8 -.6,8.4;2.9,.9 3,1.04'),
'k':(5.2,'.3,6 1.8,-.1;.5,4.8 4.8,2.6 2.4,4.35 4.8,6 5.2,5.8'),'l':(2.8,'1,4.3 2.4,1.8 2.9,.3 2,-.1 1.1,1.6 .4,5.1 1.2,6 2.7,5.7'),
'm':(7.2,'.1,6 .7,2.9 1,5.4 2.8,2.8 4,2.8 3.7,5.8 5.5,2.9 6.6,3.1 6.5,5.5 7.3,6'),
'n':(5.3,'0,6 .8,2.7 1,5.5 2.8,2.9 4.3,3.1 4.1,5.6 5.3,6'),
'o':(5,'4.2,3.5 3.3,2.5 1.4,2.8 .1,4.5 .5,5.7 2.1,6.1 3.8,5.3 4.5,3.8 3.8,3.1'),
'p':(5.1,'.8,8.2 1.7,2.8 1.35,4.9 3.1,3 4.5,3 5.1,4.1 4.4,5.6 2.9,5.9 1.3,5.4'),
'q':(5,'4.1,3.15 2.7,2.5 1.1,3.3 .2,5 1.3,6.1 3.6,5.1 4.3,2.8 3.5,8.4 5.4,7.4'),
'r':(4.5,'0,6 .7,3 1.2,5 1.9,3.4 3.2,2.7 4.6,3.1'),
's':(4.8,'4.4,3 3.3,2.5 1.5,2.9 1.45,3.8 3.6,4.7 3.5,5.75 1.7,6.15 .3,5.6'),
't':(4.1,'2.2,1.1 1.5,3.45 1,5.5 1.9,6.1 4,5.6;0,3.3 4,3.1'),
'u':(5.4,'1,2.8 .5,5.2 1.7,6 3.5,4.9 4.4,2.9 3.9,5.6 5.4,5.9'),
'v':(5,'0,2.9 1.4,5.8 2.6,5.5 4.8,2.6'),'w':(7,'0,2.8 1.3,5.9 2.8,5.4 3.6,3.7 4,5.8 5.35,5.5 6.8,2.7'),
'x':(5,'0,2.8 1.6,3.7 4.7,6;4.7,2.6 2.8,4.5 .2,5.9'),'y':(5.2,'1,2.8 .4,5.1 1.4,6 3.7,4.9 4.8,2.7 4.1,5.8 3.1,8.5 1.1,9 .6,8.2 2,7.4 5.4,6'),
'z':(4.7,'.3,3 4.45,2.8 2.9,4.1 .45,6 4.6,6'),
'A':(6.2,'0,6 2.9,.1 3.6,0 5.7,6;1.1,4 5.5,3.6'),
'B':(5.8,'.4,6 1.05,.2 3.2,0 5.1,1.2 4.7,2.2 1,3 3.55,2.9 5.5,4 5,5.2 2.7,6 .4,6'),
'C':(6.3,'5.8,1 4.8,.45 2.8,.45 .95,2 .3,4.2 1.65,5.85 3.9,6 5.7,5.3'),
'D':(6.3,'.2,6 .9,.15 2.9,.1 5.5,1.1 6,3.2 4.7,5.45 2.6,6 .2,6'),
'E':(5.6,'5.3,.3 1,.4 .35,6 5.6,5.8;1,3.2 4.4,3'),
'F':(5.5,'5.3,.15 1.3,.2 .4,6;1,3.3 4.4,3'),
'G':(6.4,'5.9,1 4.8,.4 2.8,.5 1.2,1.8 .5,4.3 2.3,5.9 4.5,5.8 5.8,4.8 5.8,3.7 3.8,3.7'),
'H':(6,'1.1,.25 .15,6;5.5,.2 4.8,6;1,3.1 5.5,2.95'),
'I':(3.6,'.3,.2 3.7,.15;2,.1 1.6,5.95;.1,6 3.55,5.8'),
'J':(5.2,'5.1,.2 4.6,4.8 3.6,6 1.7,6 .4,4.9'),
'K':(6.1,'1.3,.2 .65,6;5.6,.35 1.05,3.7 5.9,5.85'),
'L':(5,'1.6,.2 .65,6 4.9,5.8'),
'M':(7.1,'.2,6 1.05,.15 3.6,4.1 6.25,.15 6.65,6'),
'N':(6.1,'.5,6 1.2,.15 5.25,5.9 5.8,.5'),
'O':(6.4,'5.5,1.2 4.05,.35 2.15,.5 .6,2.9 .6,4.7 1.7,5.8 3.9,5.9 5.55,4.3 6,2.2 5.5,1.2'),
'P':(5.5,'.45,6 1,.2 3.25,.2 5.05,1.4 4.8,2.6 3.2,3.4 .85,3.5'),
'Q':(6.4,'5.5,1.2 4.05,.35 2.15,.5 .6,2.9 .6,4.7 1.7,5.8 3.9,5.9 5.55,4.3 6,2.2 5.5,1.2;3.4,4.55 6.4,6.6'),
'R':(5.8,'.45,6 1,.2 3.25,.2 5.05,1.4 4.8,2.6 3.2,3.4 .85,3.5;2.5,3.5 5.55,6'),
'S':(5.7,'5.5,.9 3.9,.35 2.2,.3 1.05,1.25 1.5,2.4 4.6,3.55 5.05,4.95 3.55,5.95 1.5,6 .5,5.45'),
'T':(6.1,'0,.45 6,.2;3.1,.5 2.8,6'),
'U':(6.1,'1,.4 .5,4.1 1.45,5.75 3.2,6 4.9,5.15 5.7,.3'),
'V':(6,'.3,.25 2.65,6 5.75,.35'),
'W':(7.9,'.25,.45 1.65,6 3.65,2.5 4.8,6 7.45,.4'),
'X':(6.2,'.65,.25 5.8,5.9;5.8,.35 .35,5.8'),
'Y':(6.2,'.35,.25 2.95,3.45 5.7,.2;2.95,3.45 2.75,6'),
'Z':(6.2,'.75,.35 5.8,.15 .6,5.9 5.55,5.65'),
'.':(1.9,'.85,5.9 1.05,6.05'),',':(2.1,'1.25,5.6 1.2,6.5 .5,7.2'),
';':(2.1,'1.1,3.5 1.15,3.7;1.25,5.6 1.1,6.7 .45,7.25'),
':':(2.1,'1.1,3.5 1.15,3.7;1.25,5.7 1.2,5.85'),
"'":(2.0,'1.05,.4 1,1.5 .65,2.35'),
'-':(4.2,'.35,4.1 3.85,3.95'),
'?':(5.5,'.45,1.05 1.8,.05 3.95,.45 4.7,1.4 3.55,2.9 2.5,4;2.25,5.8 2.25,6.05'),
'!':(2,'.95,.1 .75,4.25;.8,5.85 .8,6.1'),
}
GLYPHS={k:(w,[[tuple(map(float,p.split(','))) for p in line.split()] for line in drawing.split(';')]) for k,(w,drawing) in GLYPHS.items()}

def smooth(points):
    if len(points)<3:return points
    out=[points[0]]
    for i in range(len(points)-1):
        p0=points[max(0,i-1)];p1=points[i];p2=points[i+1];p3=points[min(len(points)-1,i+2)]
        for part in range(1,5):
            t=part*.25
            q=tuple(.5*((2*b)+(-a+c)*t+(2*a-5*b+4*c-d)*t*t+(-a+3*b-3*c+d)*t*t*t) for a,b,c,d in zip(p0,p1,p2,p3))
            out.append(q)
    return out

FONT=Path('/usr/share/fonts/opentype')
SERIF=lambda size,italic=False:ImageFont.truetype(str(FONT/'urw-base35'/('NimbusRoman-Italic.otf' if italic else 'NimbusRoman-Regular.otf')),size)
ZH=lambda size:ImageFont.truetype(str(FONT/'noto/NotoSerifCJK-Regular.ttc'),size,index=2)
GRAY='#2b2b30'
STYLES=[(4.85,4.1,.21,1.60, .72), (4.28,3.92,.09,1.9,.45), (4.65,3.65,.33,1.68,.87), (4.47,3.88,-.02,1.72,.36),(4.70,3.64,.18,1.76,.62)]

def charw(c,w):
    return ((GLYPHS.get(c,(2.6,))[0]+.39) if c!=' ' else 3.5)*w

def handwriting(p,line,x,y,style,rnd):
    sx,sy,slant,thickness,link=style
    bounds=[];last=None
    length=sum(charw(c,sx) for c in line)
    if x+length>1140:sx*= (1140-x)/length
    for ix,ch in enumerate(line):
        bounds.append(x)
        cw=charw(ch,sx)
        if ch==' ':
            x+=cw*rnd.uniform(.82,1.20);last=None;continue
        g=GLYPHS.get(ch)
        if not g:x+=cw;last=None;continue
        kx=sx*rnd.uniform(.91,1.09);ky=sy*rnd.uniform(.85,1.13)
        base=y+rnd.uniform(-2.8,2.8)+2.6*math.sin(ix*.24)
        lean=slant+rnd.uniform(-.12,.12)
        color=tuple(rnd.randint(22,44)+i*3 for i in range(3))
        width=max(1,round(thickness*rnd.uniform(.74,1.34)))
        maybe=None
        for seg,path in enumerate(g[1]):
            points=[(x+kx*u+(6-v)*ky*lean+rnd.uniform(-.62,.62),base+ky*(v-6)+rnd.uniform(-.7,.7)) for u,v in path]
            if seg==0:
                if last and rnd.random()<link and abs(last[1]-points[0][1])<11 and abs(last[0]-points[0][0])<17:
                    p.line(smooth([last,((last[0]+points[0][0])*.5, last[1]+1),points[0]]),fill=color,width=1)
                maybe=points[-1]
            p.line(smooth(points),fill=color,width=width,joint='curve')
            if len(points)==2 and abs(points[0][0]-points[-1][0])<1 and abs(points[0][1]-points[-1][1])<1:
                a,b=points[0];p.ellipse((a-1.15,b-1.15,a+1.15,b+1.15),fill=color)
        last=maybe if ch.isalpha() else None
        x+=cw*rnd.uniform(.88,1.10)
    bounds.append(x)
    return bounds

def wrap(text,font,sz,start=0):
    full=1055
    words=text.split();lines=[];buf=''
    for word in words:
        trial=(buf+' '+word).strip()
        if buf and font(trial,sz)>full-(start if not lines else 0):
            lines.append(buf);buf=word
        else:buf=trial
    if buf:lines.append(buf)
    return lines

def build_scan(i,paras,specs):
    rng=random.Random(72431+i)
    y,x=np.ogrid[0:H,0:W]
    noise=np.random.default_rng(477+i).normal(0,1.85,(H,W))
    # A scanner/phone look, not pixels from any reference: gentle vignetting, warm sleeve shadow varying across sheets.
    focus=np.exp(-(((x-(1130-37*i))/(620+25*i))**2+((y-(1500-70*i))/(490+29*i))**2))
    tint=(31,38,46,55,29)[i]
    glare=np.exp(-(((x-90)/700)**2+((y-510)/810)**2))*11
    center=np.array([247,246,244]) if i!=2 else np.array([248,248,248])
    arr=np.clip(center+noise[:,:,None]+glare[:,:,None]-(focus[:,:,None]*tint*np.array([.76,1.0,1.08])),0,255).astype(np.uint8)
    page=Image.fromarray(arr);p=ImageDraw.Draw(page)
    print_font=SERIF(23);ital=SERIF(22,True)
    p.text((94,67),'英语写作练习   第二节 · 读后续写',font=ZH(31),fill=GRAY)
    p.text((99,119),'阅读短文，并根据所给情节续写两个段落，使之构成一个完整的故事。',font=ZH(24),fill=GRAY)
    p.rectangle((1017,66,1145,129),outline='#6c6d69',width=1)
    p.text((1017,136),'得分 / 25',font=ZH(16),fill='#53575b')
    p.text((103,166),'A Place to Learn',font=SERIF(26,True),fill=GRAY)
    ytext=209;printed=[]
    for para in PASSAGE:
        for k,line in enumerate(wrap(para,lambda s,_:print_font.getlength(s),23,start=28)):
            xtext=126 if k==0 else 98
            p.text((xtext,ytext),line,font=print_font,fill=GRAY,anchor='ls')
            printed.append((xtext,ytext,line))
            ytext+=27
        ytext+=7
    for num in (1,3,6,7,9,12,14,17):
        if num>=len(printed):break
        xx,y0,line=printed[num]
        if i==2 and num%2:continue
        off=rng.randrange(12,127)
        fromx=xx+off;endx=min(1125,fromx+rng.randint(77,328),xx+print_font.getlength(line)-9)
        if endx>fromx:
            p.line(smooth([(fromx,y0+4),(fromx+(endx-fromx)*.39,y0+3+rng.randint(-3,3)),(endx,y0+5+rng.randint(-4,3))]),fill='#4b4b4e',width=rng.choice([1,1,2]))
    p.text((101,690),'注意：续写词数应为 150 左右；请按所给段落首句作答。',font=ZH(22),fill=GRAY)
    bounds={};transcript=[]
    style=STYLES[i]
    for j,para in enumerate(paras):
        starter=STARTERS[j];yfirst=(771,1224)[j]
        xmax=float(ital.getlength(starter))+110
        rows=wrap(para,lambda ss,sz:sum(charw(c,sz) for c in ss),style[0],start=xmax-92)
        if len(rows)>10:raise ValueError(f'writing exceeds 10 lines on sheet {i+1}, block {j+1}: {rows}')
        for r in range(10):
            guide=yfirst+r*41
            p.line(smooth([(95,guide+3),(440,guide+3),(769,guide+4),(1145,guide+2)]),fill='#777677',width=1)
        p.text((103,yfirst),starter,anchor='ls',font=ital,fill=GRAY)
        for r,line in enumerate(rows):
            yy=yfirst+r*41
            pos=xmax+rng.randint(6,12) if r==0 else 100+rng.randint(0,13)
            xx=handwriting(p,line,pos,yy,style,rng)
            # Natural self-edit artifacts in dark pencil, on authored text only.
            if (i,r,j) in [(0,1,0),(1,5,1),(3,3,1),(4,2,1)] and len(line)>12:
                idx=next((k for k,c in enumerate(line) if k>9 and c==' '),11)
                end=line.find(' ',idx+2);end=end if end>idx else min(len(line),idx+6)
                if end<len(xx) and end>idx+2:
                    a,b=xx[idx+1],xx[end]
                    p.line(smooth([(a,yy-12),(b,yy-16),(a+2,yy-9),(b-2,yy-12)]),fill='#423d3d',width=1)
                    handwriting(p,line[idx+1:end],a,yy-20,(style[0]*.88,style[1]*.63,style[2],1.1,.6),rng)
            for word,kind,label,explanation in specs:
                if word not in bounds and word in line:
                    k=line.index(word);bounds[word]=(xx[k],yy,xx[k+len(word)])
            transcript.append((starter+' ' if r==0 else '')+line)
        transcript.append('')
    p.text((100,1691),'合成样卷 · 非真实学生材料',font=ZH(20),fill='#4f4d4a')
    p.text((1040,1695),f'样卷 {i+1:02d} / 05',font=ZH(16),fill='#595b5b')
    # Paper edge and modest scan blur; preserve straight A4 geometry for overlay.
    p.line((1236,0,1236,H),fill='#d0c9c2',width=4)
    page=page.filter(ImageFilter.GaussianBlur((.40,.47,.28,.54,.39)[i]))
    marks=[]
    for j,(word,kind,label,explanation) in enumerate(specs):
        if word not in bounds:
            # Controlled phrase fixture (not fuzzy search); expect all declared words to map.
            raise ValueError(f'missing mark {word!r} on {i+1}; was it split across the scan lines? {transcript}')
        xx,yy,end=bounds[word]
        if kind=='note':
            xx,yy,end=105,1650,1050; y2=1680
        elif kind=='strike':
            yy-=11;y2=yy-3
        elif kind=='circle':
            xx-=3;end+=4;yy-=22;y2=yy+28
        else:
            yy+=5;y2=yy-.4
        marks.append(dict(id=f'demo-{i+1:02d}-{j}',kind=kind,x=round(xx/W,6),y=round(yy/H,6),x2=round(end/W,6),y2=round(y2/H,6),label=label,note=explanation,excerpt=word))
    return page,marks,'\n'.join(transcript).strip()

def main():
    pdf=canvas.Canvas(str(OUT/'practice.pdf'),pagesize=A4,pageCompression=1,invariant=1)
    pdf.setTitle('Reading for Story Continuation - Five Synthetic Practice Scans')
    pdf.setAuthor('Grading Workbench Synthetic Demo')
    fixture=[]
    for i,(score,points,paras,specs,reasons) in enumerate(DATA):
        page,marks,transcript=build_scan(i,paras,specs)
        jpeg=io.BytesIO();page.save(jpeg,format='JPEG',quality=89,subsampling=1,optimize=True)
        jpeg.seek(0);pdf.drawImage(ImageReader(jpeg),0,0,width=A4[0],height=A4[1]);pdf.showPage()
        fixture.append(dict(sourceIndex=i,reference=f'样卷 {i+1:02d}',time='',score=score,scoreSpot={'x':.831,'y':.048},marks=marks,transcript=transcript,points=points,reasons=reasons))
    pdf.save()
    (OUT/'results.json').write_text(json.dumps(dict(version=1,sha256=hashlib.sha256((OUT/'practice.pdf').read_bytes()).hexdigest(),pages=fixture),ensure_ascii=False,indent=2)+'\n',encoding='utf8')
    # Export constants for the application. This is generated only when working outside repo scripts.
    if Path(__file__).parent.name!='scripts':
        (OUT.parent/'demo-constants.json').write_text(json.dumps(dict(task={'title':TITLE,'prompt':TASK},region={'x':.073,'y':.420,'x2':.931,'y2':.917}),ensure_ascii=False,indent=2)+'\n',encoding='utf8')

if __name__=='__main__':main()
