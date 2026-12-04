"""Create two anonymous synthetic A4 answer sheets and independent, word-level references.

Run with Python 3 and the same Pillow, NumPy and ReportLab dependencies as demo.py:
  python3 -B scripts/effort-fixtures.py OUTPUT_DIRECTORY
Only setup.json and source.pdf are inputs to the grading app. The reference is for offline scoring.
"""
import argparse
import hashlib
import io
import json
import math
import random
import statistics
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas
from demo import A4, H, SERIF, W, charw, handwriting

SHEETS = {
    'normal': {
        'title': 'The Torn Ticket',
        'story': 'While waiting for the last bus, I saw a child searching for a ticket. A gust blew paper across the station. The child ran into the waiting room. I stayed outside and looked under the bench.',
        'starters': ['When the wind stopped, the platform was empty.', 'The waiting room door opened at last.'],
        'answers': ['At dusk I found a torn ticket beside the bench. Two wet map lay under it. I picked them up. A red lamp was still on. Then I heard footsteps. A guard stopped to spoke with me about the ticket. He ask me to watch the gate while he looked outside. We had almost missed the last bus.',
                    'A child stood there with a small blue bag. I saw him pull out the other half of the ticket. He could not finds his seat, so I showed him the way. The bus waited until we were both safely inside. I put the two halves together and waved goodbye.'],
        'issues': [('map','maps','plural noun after Two'),('spoke','speak','base verb after to'),('ask','asked','completed event in past narrative'),('finds','find','base verb after could not')],
        'protected': ['Then','bench.','gate','halves'],
        'struckBefore': ('put','wrote'),
        'scale': .71, 'pitch': 40, 'seed': 896143,
    },
    'dense': {
        'title': 'Letters after the Rain',
        'story': 'During a storm, rainwater entered the cellar. Several old cardboard boxes were on the floor. My family was away. I had never opened the boxes, but I knew that one of them mattered to my grandmother.',
        'starters': ['By sunrise the leaking pipe had filled our cellar.', 'The smallest box felt much heavier than the others.'],
        'answers': ['I tried to lift the boxes, but the floor was slippery. Then a neighbor brought a rope and a pair of boots. She had already tie one end to a heavy wooden rail. The first two box were light enough for me to carry. One of the handles were loose, so I held the base. We managed move the last box before the rain returned. The water was still rising when we reached the stairs.',
                    'Inside it lay a stack of letters wrapped in brown paper. The edges were damp, but the writing was still clear. I spread the letters on a towel and opened the window. A breeze lifted one corner. I caught it before it fell. That night the cellar was dark, and our table was full. Each envelope told a little of the story we had saved.'],
        'issues': [('tie','tied','past participle after had already'),('box','boxes','plural after first two'),('were','was','singular subject One of the handles'),('move','to move','missing to after managed; insertion anchored to move or managed')],
        'issueContexts': {'box':'two box were','were':'handles were loose,'},
        'protected': ['Then','boots.','breeze','Each'],
        'struckBefore': ('caught','held'),
        'scale': .50, 'pitch': 24, 'seed': 105944,
    },
}

def save_json(p, value):
    p.write_text(json.dumps(value, ensure_ascii=False, indent=2)+'\n',encoding='utf8')

def make_pen_word(word, rng, scale):
    width=math.ceil(sum(charw(ch,4.05) for ch in word)*1.22)+38
    tile=Image.new('RGBA',(width,73))
    handwriting(ImageDraw.Draw(tile),word,9,44,(4.05,3.89,.16,2.05,.58),rng)
    box=tile.getbbox()
    if box is None:
        raise ValueError(word)
    tile=tile.crop(box)
    tile=tile.resize((max(1,round(tile.width*scale)),max(1,round(tile.height*scale))),Image.Resampling.LANCZOS)
    return tile,round((box[1]-44)*scale)

def compose(out,name,s):
    dst=out/name
    dst.mkdir(parents=True,exist_ok=True)
    rng=random.Random(s['seed'])
    noise=np.random.default_rng(s['seed']).normal(0,1.6,(H,W))
    y,x=np.ogrid[:H,:W]
    shadow=10*(x/W)**2+7*(y/H)**2
    gray=249+noise-shadow
    page=Image.fromarray(np.uint8(np.clip(np.stack([gray+1,gray,gray-2],axis=-1),0,255)))
    draw=ImageDraw.Draw(page)
    draw.text((98,78),'English writing practice     /     Story continuation',font=SERIF(29),fill='#3e4145')
    draw.text((98,151),s['title'],font=SERIF(38,True),fill='#252929')
    font=SERIF(23)
    ytext=238
    for para in [s['story'],'Continue the story in two paragraphs from the given opening lines. Write about 140 words.']:
        line=''
        for word in para.split():
            if font.getlength((line+' '+word).strip())>1020:
                draw.text((98,ytext),line,font=font,fill='#393939')
                ytext+=33
                line=''
            line=(line+' '+word).strip()
        draw.text((98,ytext),line,font=font,fill='#393939')
        ytext+=48
    draw.text((98,535),'Answer',font=SERIF(21,True),fill='#454545')
    draw.text((94,1672),'Synthetic handwriting study  /  No real student material',font=SERIF(18),fill='#555555')
    pitch=s['pitch']; baseline=625; left=104;right=1120
    all_rows=[]; words=[]; issue_contexts=s.get('issueContexts',{})
    for para,answer in enumerate(s['answers']):
        starter=s['starters'][para]
        style=SERIF(19 if name=='normal' else 16,True)
        draw.text((left,baseline),starter,font=style,fill='#434343',anchor='ls')
        ext=draw.textbbox((left,baseline),starter,font=style,anchor='ls')
        current=[{'text':starter,'type':'printed','xy':ext}]; x0=ext[2]+12
        for word in answer.split():
            annotated=[]
            if word==s['struckBefore'][0]:
                annotated.append((s['struckBefore'][1],'crossed'))
            annotated.append((word,'active'))
            for string,kind in annotated:
                tile,above=make_pen_word(string,rng,s['scale'])
                if x0+tile.width>right:
                    all_rows.append((baseline,current))
                    baseline+=pitch;current=[];x0=left+rng.randint(0,7)
                yy=baseline+above+rng.choice([-1,0,0,1])
                page.paste(tile,(x0,yy),tile)
                coords=[x0,yy,x0+tile.width,yy+tile.height]
                if kind=='crossed':
                    mid=yy+tile.height//2
                    draw.line((x0-2,mid+2,coords[2]+3,mid-1),fill='#323334',width=2)
                    draw.line((x0-1,mid-1,coords[2]+2,mid+1),fill='#363638',width=1)
                cell={'text':string,'type':kind,'xy':coords}
                current.append(cell)
                x0+=tile.width+rng.randint(7,11) if name=='normal' else tile.width+rng.randint(5,8)
        all_rows.append((baseline,current))
        baseline+=round(pitch*1.65)
    # Pale horizontal guides under the writing. Dark ink and strike strokes take precedence.
    a=np.asarray(page).copy()
    for base,_ in all_rows:
        for col in range(left-5,right+12):
            row=base+3+round(.48*math.sin(col/150))
            if min(a[row,col])>175:
                a[row,col]=np.minimum(a[row,col],np.array([158,162,165]))
    page=Image.fromarray(a).filter(ImageFilter.GaussianBlur(.24))
    page.save(dst/'page.jpg',quality=92,subsampling=0,optimize=True)
    bx=(82,585,1155,max(all_rows[-1][0]+23,585+round(.212*H)))
    crop=page.crop(bx)
    crop.save(dst/'answer.jpg',quality=90,subsampling=0,optimize=True)
    pdf=canvas.Canvas(str(dst/'source.pdf'),pagesize=A4,pageCompression=1,invariant=1)
    pdf.setTitle(s['title']+' - synthetic writing practice')
    pdf.setAuthor('Synthetic benchmark')
    pdf.drawImage(ImageReader(str(dst/'page.jpg')),0,0,*A4)
    pdf.showPage();pdf.save()
    def norm(v):return [round(v[i]/(W,H)[i%2],5) for i in range(4)]
    reg=dict(zip(('x','y','x2','y2'),norm(bx)))
    task={'title':s['title']+' · 读后续写','prompt':'Read the following passage and continue the story in about 140 words. Use the two supplied opening sentences in order.\n\n'+s['story']+'\n\n1. '+s['starters'][0]+'\n2. '+s['starters'][1]}
    save_json(dst/'setup.json',{'task':task,'maxScore':25,'region':reg})
    rows=[];protected=[];lookup=[]
    for line_no,(base,row) in enumerate(all_rows,1):
        texts=[]
        for w in row:
            entry={'text':w['text'],'type':w['type'],'line':line_no,'pageBox':norm(w['xy'])}
            if w['type']=='active':
                lookup.append((entry,w['xy']));texts.append(w['text'])
            else:
                protected.append(entry)
                if w['type']=='printed':texts.append(w['text'])
        rows.append({'line':line_no,'baselinePx':base,'transcript':' '.join(texts)})
    flat=[w['text'] for w,_ in lookup]
    issues=[]
    for i,(word,fix,criterion) in enumerate(s['issues'],1):
        candidates=[k for k,v in enumerate(flat) if v==word]
        if word in issue_contexts:
            candidates=[k for k in candidates if ' '.join(flat[k-1:k+2])==issue_contexts[word]]
        if len(candidates)!=1:raise ValueError((name,word,candidates))
        found=lookup[candidates[0]][0]
        issues.append({'id':f'{name}-{i}','word':word,'accept':fix,'criterion':criterion,**found})
    for target in s['protected']:
        found=[w for w,_ in lookup if w['text']==target]
        if len(found)!=1:raise ValueError((name,target,found))
        protected.append(found[0])
    heights=[rect[3]-rect[1] for _,rect in lookup]
    refs={'fixture':name,'source':'New fully synthetic, anonymous handwriting; seeded digitized pen paths from demo.py; scan softness and individual glyph perturbation.','referenceVersion':1,'pagePixels':[W,H],'pageMm':[210,297],'answerRegion':reg,'geometry':'pageBox specifies normalized left,top,right,bottom relative to whole oriented page; y increases down. Physical row count includes printed and cancelled words, excludes empty lines.',
          'pitchPx':pitch,'pitchMm':round(pitch*297/H,2),'medianActiveWordInkHeightPx':statistics.median(heights),'medianActiveWordInkHeightMm':round(statistics.median(heights)*297/H,2),'inkHeightDefinition':'Median alpha bounding height of the actual strokes drawn for each active word, all words in the sheet, before the common scan blur. Includes ascenders, descenders and stroke variation; not point size.',
          'issueUnit':'One independent dependency, any grammatically equivalent minimal repair accepted. Repeated suggestions for the same construction count once. Harmless style or punctuation suggestions are not grammar hits; a substantive correction imposed on an already-correct word is a false positive. Count false edits on printed/cancelled controls even if it also proposes a true edit elsewhere. Withholding uncertain readings does not count as FPs; keep recall denominator fixed.',
          'rubric':'Current suggestedRubric(25, task.title, task.prompt), narrative continuation. No gold numeric score.','rows':rows,'words':[w for w,_ in lookup],'issues':issues,'protected':protected}
    save_json(dst/'reference.json',refs)
    print(name, 'rows',len(rows),'wordHeight',statistics.median(heights),'px','pitch',pitch,'px','rect',reg,'referenceSHA256',hashlib.sha256((dst/'reference.json').read_bytes()).hexdigest())

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output',type=Path)
    args=parser.parse_args()
    for key,values in SHEETS.items(): compose(args.output,key,values)
