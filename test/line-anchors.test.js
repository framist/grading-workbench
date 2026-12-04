import assert from 'node:assert/strict';
import test from 'node:test';
import { anchorsFromCrop, blockedTarget, detectLineAnchors, locateQuote } from '../src/lineAnchors.ts';

// An invented worksheet: a typeset-style direction, a sloping cursive-style answer,
// horizontal rules through descenders, a separate answer and isolated scanner speckles.
function sample({ blur = false, strike = false, skew = true, noise = true, throughWord = false } = {}) {
  const width = 280, height = 132;
  const gray = new Uint8Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) gray[y * width + x] = 238 + Math.floor(12 * x / width);
  const set = (x, y, v) => { if (x >= 0 && x < width && y >= 0 && y < height) gray[y * width + x] = v; };
  const stroke = (x, y, u, v, color = 40, size = 1) => {
    const steps = Math.max(1, Math.abs(x-u), Math.abs(y-v));
    for (let i = 0; i <= steps; i++)
      for (let k = 0; k < size; k++)
        set(Math.round(x + (u-x)*i/steps)+k, Math.round(y + (v-y)*i/steps),color);
  };
  for (const y of [36,76,119]) stroke(4,y,275,y,145);
  for (const [x,n] of [[18,4],[57,6],[111,3]]) {
    for(let c=0;c<n;c++){
      const l=x+c*6;
      stroke(l,13,l,24,48,2);stroke(l,13,l+4,13,48);
      stroke(l,18,l+3,18,48);stroke(l,24,l+4,24,48);
    }
  }
  const positions=[24,77,127];
  for(const [row, words] of [[62,[7,6,4]],[103,[5,7,6]]]){
    for (let k=0;k<words.length;k++){
      let x=positions[k];
      for(let c=0;c<words[k];c++,x+=5){
        const y=row+Math.round(skew ? .012*x + Math.sin(c+row)*.6 : 0);
        const tall=8+((c+row)%4);
        stroke(x,y-2,x+3,y-tall,35,2);stroke(x+3,y-tall,x+2,y,40,2);
        stroke(x+2,y,x+5,y-2,40,2);
      }
    }
  }
  if(throughWord) stroke(2,60,160,58,50);
  if(strike) stroke(65,58,120,58,45,2);
  if(noise) for(let i=0;i<160;i++)set((i*119)%width,(i*47)%height,84);
  const data=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    let v=gray[y*width+x];
    if(blur){
      let sum=0,n=0;
      for(let j=Math.max(0,y-4);j<=Math.min(height-1,y+4);j++) for(let i=Math.max(0,x-4);i<=Math.min(width-1,x+4);i++){sum+=gray[j*width+i];n++;}
      v=sum/n;
    }
    data.set([v,v,v,255],(y*width+x)*4);
  }
  return {data,width,height};
}

test('locates the quoted physical word of a sloping answer below printed instructions, noise and rules',()=>{
  const a=detectLineAnchors(sample());
  assert.equal(a.lines.length,3);
  const [printed,first,second]=a.lines;
  assert.deepEqual(a.lines.map(l=>l.id),['L1','L2','L3']);
  assert.equal(first.words.length,3);
  assert.equal(second.words.length,3);
  const actual=first.words[1];
  const slightlyOff={...actual,x:actual.x+.007,y:actual.y-.006};
  assert.deepEqual(locateQuote(a,first.id,'Student brings pens','brings',slightlyOff),actual);
  assert.equal(locateQuote(a,printed.id,'Student brings pens','brings',slightlyOff),null);
  assert.equal(locateQuote(a,second.id,'Student brings pens','brings',slightlyOff),null);
  assert.equal(locateQuote(a,first.id,'Student brings pens','brings',first.words[2]),null);
  const spanning={...actual,x2:first.words[2].x2};
  assert.equal(locateQuote(a,first.id,'Student brings pens','brings',spanning),null);
  assert.equal(locateQuote(a,first.id,'Student [?] pens','pens',first.words[2]),null);
});

test('preserves token boundaries and rejects merged, repeated or physically inconsistent evidence',()=>{
  const a=detectLineAnchors(sample({skew:false,noise:false})),line=a.lines[1],box=line.words[1];
  assert.ok(locateQuote(a,line.id,'Student brings pens.','pens',line.words[2]));
  assert.equal(locateQuote(a,line.id,'Student brings pens','bring',box),null);
  assert.equal(locateQuote(a,line.id,'bring bring pens','bring',box),null);
  assert.equal(locateQuote(a,line.id,'Student brings ten pens','brings',box),null);
  assert.equal(locateQuote(a,line.id,'I extraordinarily pens','extraordinarily',box),null);
  assert.equal(locateQuote(a,'L99','Student brings pens','brings',box),null);
  assert.equal(locateQuote(undefined,line.id,'Student brings pens','brings',box),null);
  assert.equal(locateQuote(a,line.id,'Student brings pens','brings',{x:0,y:0,x2:1,y2:1}),null);
});

test('withholds direct red ink for blurred, blank and struck-through writing',()=>{
  assert.equal(detectLineAnchors(sample({blur:true})).lines.some(l=>l.words.length>0),false);
  const a=detectLineAnchors(sample({strike:true,noise:false}));
  const row=a.lines[1];
  const crossed={x:77/280,x2:109/280,y:51/132,y2:64/132};
  assert.equal(locateQuote(a,row.id,'Student brings pens','brings',crossed),null);
  assert.ok(row.blocked?.length);
  assert.ok(blockedTarget(a,row.id,row.words[row.blocked[0]]));
  assert.equal(blockedTarget(a,row.id,row.words[0]),false);
  assert.equal(blockedTarget(a,row.id,row.words.at(-1)),false);
  const blank=sample();
  blank.data.fill(255);
  assert.deepEqual(detectLineAnchors(blank),{version:1,lines:[]});
});

test('crop decoding never opens a URL and respects cancellation',async()=>{
  assert.deepEqual(await anchorsFromCrop('https://invalid.example/whole-sheet.jpg'),{version:1,lines:[]});
  await assert.rejects(anchorsFromCrop('data:image/jpeg;base64,bm90LWEtcGljdHVyZQ==',AbortSignal.abort()),{name:'AbortError'});
});

test('a ruled baseline continuing to the edge of the writing area is distinct from a local deletion', () => {
  const sampleImage = sample({throughWord:true, noise:false});
  const {width,height,data} = sampleImage;
  // Crop just beyond the last word, as on a preview that ends near a paper edge.
  const w=158, dataCrop=new Uint8ClampedArray(w*height*4);
  for (let y=0;y<height;y++)
    dataCrop.set(data.subarray(y*width*4,(y*width+w)*4), y*w*4);
  const lines=detectLineAnchors({width:w,height,data:dataCrop}).lines;
  const row=lines.find(line=>line.box.y < .44 && line.box.y2 > .43);
  assert.ok(row?.words.length);
  const last=row.words.length-1;
  assert.ok(!row.blocked?.includes(last), 'the ruled baseline through the final word is not a deletion');
});
