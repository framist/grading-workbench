// Run after staging the PDF.js assets. All tests use a local synthetic page.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { degrees, PDFDocument, rgb } from 'pdf-lib';
import { createServer } from 'vite';
import { chromium } from 'playwright';

const existing = await PDFDocument.load(await readFile('public/demo/practice.pdf'));
async function makeSample(cropped) {
  const sample = await PDFDocument.create();
  const [page] = await sample.copyPages(existing, [0]);
  sample.addPage(page);
  if (cropped) page.setCropBox(43, 71, 427, 611);
  page.setRotation(degrees(cropped ? 90 : 270));
  const box = page.getCropBox();
  const cx = box.x + .72*box.width, cy = box.y + .74*box.height;
  // Isolate the existing blue registration target and the margin it faces at 90°/270°.
  // The black rule above it supplies an independent, visibly occupied candidate box.
  page.drawRectangle({x:cx-55, y:cy-55, width:110, height:110, color:rgb(1,1,1)});
  page.drawRectangle({x:cx-.04*box.width, y:box.y+.04*box.height,
    width:.08*box.width, height:.12*box.height, color:rgb(1,1,1)});
  page.drawRectangle({x:cx-12, y:cy+15+.017*box.height, width:24, height:2, color:rgb(0,0,0)});
  // Center coordinates are expressed in the unrotated CropBox, from top left.
  for (const [x, y, color] of [[0.17, 0.68, rgb(1,0,1)], [0.72, 0.26, rgb(0,0,1)]]) {
    page.drawRectangle({x:box.x + x*box.width - 10, y:box.y + (1-y)*box.height - 10,
      width:20, height:20, color});
  }
  return { encoded:Buffer.from(await sample.save()).toString('base64'), cropped, box };
}

const server = await createServer({server:{host:'127.0.0.1',port:0},logLevel:'error',
  plugins:[{
    name:'geometry-preview',
    resolveId(id) { if (id === '/geometry-preview.js') return id; },
    load(id) {
      if (id === '/geometry-preview.js') return `export {createElement} from 'react';
        export {createRoot} from 'react-dom/client'; export {Paper} from '/src/Workspace.tsx';`;
    },
  }],
  optimizeDeps:{include:['pdf-lib','pdfjs-dist/legacy/build/pdf.mjs','react','react-dom/client','react/jsx-runtime','lucide-react']}});
let browser;
try {
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({headless:true,
    ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {}),
    args:['--no-sandbox','--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']});
  const page = await browser.newPage({serviceWorkers:'block'});
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin && !['blob:','data:'].includes(url.protocol)) return route.abort();
    if (url.pathname === '/geometry-probe') return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="en"><title>Geometry test</title></html>'});
    return route.continue();
  });
  await page.goto(origin + '/geometry-probe');
  for (const cropped of [false, true]) {
    const result = await page.evaluate(async ({ encoded, cropped, box }) => {
      const {inspectPDF, makeRender, renderReviewPage, buildPDF} = await import('/src/pdf.ts');
      const {newBatch, changePage, pageApproval, setPrivacyMasks, rotatePage, displaySize, exportManifest} =
        await import('/src/model.ts');
      const {assistedNew,basisFor} = await import('/src/assistance.ts');
      const {renderAnnotatedReviewPage} = await import('/src/reviewImage.ts');
      const {Paper, createRoot, createElement} = await import('/geometry-preview.js');
      const {PROOF_FONT} = await import('/src/inkLayout.ts');
      const check = (value, message) => { if (!value) throw Error(message); };
      const blob = new Blob([Uint8Array.from(atob(encoded), c=>c.charCodeAt(0))], {type:'application/pdf'});
      const doc = await inspectPDF(blob);
      const orient = (x,y,angle) => [[x,y],[1-y,x],[1-x,1-y],[y,1-x]][angle/90];
      function rgba(canvas, [x,y]) {
        const ctx = canvas.getContext('2d');
        return ctx.getImageData(Math.floor(x*canvas.width), Math.floor(y*canvas.height),1,1).data;
      }
      const magenta = ([r,g,b]) => r>190 && g<35 && b>190;
      const blue = ([r,g,b]) => r<35 && g<35 && b>190;
      const black = ([r,g,b]) => r<12 && g<12 && b<12;
      const white = ([r,g,b]) => r>245 && g>245 && b>245;
      function redInkIn(canvas, rect) {
        const bytes=canvas.getContext('2d').getImageData(Math.floor(rect.x*canvas.width),
          Math.floor(rect.y*canvas.height),Math.ceil((rect.x2-rect.x)*canvas.width),
          Math.ceil((rect.y2-rect.y)*canvas.height)).data;
        let count=0;
        for (let i=0;i<bytes.length;i+=4)
          if (bytes[i]-bytes[i+1]>60 && bytes[i]-bytes[i+2]>50) count++;
        return count;
      }
      // An isolated lettering specimen at the requested point size is the font oracle.
      // It has no access to the product's fitting, centering, or box geometry.
      function glyphSize(fontSize, rasterWidth) {
        const specimen=document.createElement('canvas'), ctx=specimen.getContext('2d');
        const scale=fontSize/10*rasterWidth/595.2756;
        ctx.scale(scale,scale);
        ctx.font=PROOF_FONT;
        ctx.fillText('ink',5,19);
        const {width,height}=specimen, pixels=ctx.getImageData(0,0,width,height).data;
        let left=width,top=height,right=0,bottom=0;
        for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
          if (pixels[(y*width+x)*4+3]<128) continue;
          left=Math.min(left,x); right=Math.max(right,x);
          top=Math.min(top,y); bottom=Math.max(bottom,y);
        }
        return [right-left+1,bottom-top+1];
      }
      async function jpegCanvas(url) {
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width=image.naturalWidth; canvas.height=image.naturalHeight;
        canvas.getContext('2d').drawImage(image,0,0);
        return canvas;
      }
      // Inspect actual painted pixels. Neither the expected anchor nor the expected label
      // uses the layout engine, its surface mask, or its published placement bounds.
      function measureInk(canvas, original, source, location, state, description) {
        const {width:w,height:h} = canvas;
        const ctx = canvas.getContext('2d');
        const bytes = ctx.getImageData(0,0,w,h).data;
        const base = original.getContext('2d').getImageData(0,0,w,h).data;
        const inside = (x,y,r) => x >= r.x && x <= r.x2 && y >= r.y && y <= r.y2;
        const anchorBand = {x:source.x-.004, x2:source.x2+.004, y:source.y2-.003, y2:source.y2+.010};
        const expected=glyphSize(location.fontSize,w);
        const cx=(location.x+location.x2)/2, cy=(location.y+location.y2)/2;
        const dx=(expected[0]/2+2)/w, dy=(expected[1]/2+2)/h;
        const labelBand={x:cx-dx,x2:cx+dx,y:cy-dy,y2:cy+dy};
        let lettering=0, anchor=0, stray=0, overlaps=0, outsideBox=0, left=w, right=0, top=h, bottom=0;
        for (let y=0; y<h; y++) for (let x=0; x<w; x++) {
          const i=(y*w+x)*4, r=bytes[i], g=bytes[i+1], b=bytes[i+2];
          if (bytes[i+3]<100 || r-g<65 || r-b<55 || Math.abs(g-b)>42) continue;
          const nx=(x+.5)/w, ny=(y+.5)/h;
          if (inside(nx,ny,labelBand)) {
            lettering++;
            if (!inside(nx,ny,location)) outsideBox++;
            if (Math.min(base[i],base[i+1],base[i+2])<150) overlaps++;
            left=Math.min(left,x); right=Math.max(right,x);
            top=Math.min(top,y); bottom=Math.max(bottom,y);
          } else if (inside(nx,ny,anchorBand)) anchor++;
          else stray++;
        }
        check(anchor >= 8,description+' lost its source underline');
        check(!stray,description+' has '+stray+' off-target pixels');
        check(state==='occupied' ? overlaps>0 : overlaps===0, description+' label overlap with original ink: '+overlaps);
        if (state==='too narrow at 18pt') check(outsideBox>0, description+' incorrectly clipped the writing to its box');
        check(lettering>=16 && right-left>=5 && bottom-top>=3,description+' has no legible label at the requested centre');
        check(Math.abs(right-left+1-expected[0])<=2 && Math.abs(bottom-top+1-expected[1])<=2,
          description+' expected glyph dimensions '+expected+' but got '+[right-left+1,bottom-top+1]);
        return [left/w, top/h, (right+1)/w, (bottom+1)/h];
      }
      async function checkPreview(batch, inspect) {
        const host=document.body.appendChild(document.createElement('div'));
        let root, timer;
        try {
          await new Promise((resolve,reject) => {
            root=createRoot(host,{onUncaughtError:reject});
            timer=setTimeout(()=>reject(Error('Page preview did not become ready within 10 seconds')),10000);
            root.render(createElement(Paper,{doc,p:batch.pages[0],batch,tool:'select',zoom:1,
              selected:null,disabled:true,onProof(){},onReady:ready=>{if(ready)requestAnimationFrame(()=>requestAnimationFrame(resolve));},
              onError:reason=>reject(Error(reason))}));
          });
          const ink=host.querySelector('.paper[data-ready="true"] .paper-ink');
          check(ink,'Page preview did not become ready');
          return inspect(ink);
        } finally { clearTimeout(timer); root.unmount(); host.remove(); }
      }
      try {
        let batch = assistedNew(newBatch(doc.id,'geometry.pdf','upload',doc.infos));
        batch.setup.scoringEnabled=false;
        check(doc.infos[0].printSafe === !cropped,'Detect cropped sheets for physical alignment advice');
        const rotation = doc.infos[0].rotate;
        const [mx,my] = orient(.17,.68,rotation);
        batch = setPrivacyMasks(batch,0,[{x:mx-.042,y:my-.042,x2:mx+.042,y2:my+.042}]);
        const angles=[];
        for (let turn=0; turn<4; turn++) {
          const current=batch.pages[0], angle=(rotation+turn*90)%360;
          const mask=orient(.17,.68,angle), reference=orient(.72,.26,angle);
          check(angle===(current.angle + current.meta.rotate)%360,'Displayed rotation');
          const expected = angle%180 ? [box.height,box.width] : [box.width,box.height];
          const size=displaySize(current);
          check(Math.abs(size.width-expected[0])<.01 && Math.abs(size.height-expected[1])<.01,'Display geometry');
          const input=await jpegCanvas(await renderReviewPage(doc.pdf,current));
          check(Math.abs(input.width/input.height - size.width/size.height)<.002,'Preview ratio');
          check(black(rgba(input,mask)) && blue(rgba(input,reference)),'Redaction or reference moved');
          input.width=input.height=0;
          // All positions use the visible CropBox. The original target is a 20pt square
          // and remains square after a right-angle turn. Use its physical dimensions.
          const [cx,cy]=reference, [w,h]=expected;
          const source={x:cx-11/w, y:cy-11/h, x2:cx+11/w, y2:cy+11/h};
          const side=['below','left-margin','above','right-margin'][angle/90];
          const fontSize=[8,10,14,9][angle/90];
          const inline=(side) => {
            const y=side==='above' ? source.y-5/h-.034 : source.y2+5/h;
            return {side,x:cx-.04,y,x2:cx+.04,y2:y+.034,fontSize};
          };
          const left=side==='left-margin' ? .06 : .86;
          const candidate=angle%180
            ? {side,x:left,y:cy-.017,x2:left+.08,y2:cy+.017,fontSize} : inline(side);
          const original=document.createElement('canvas');
          await makeRender(await doc.pdf.getPage(1),original,current,2).promise;
          const placements=[{location:candidate, state:'clear'}];
          if (cropped && angle===0) placements.push(
            {location:inline('above'), state:'occupied'},
            {location:{...candidate,x:cx-.014,x2:cx+.014,fontSize:18},state:'too narrow at 18pt'},
          );
          for (const {location,state} of placements) {
            const centrePixel=rgba(original,[(location.x+location.x2)/2,(location.y+location.y2)/2]);
            check((state==='occupied'?black:white)(centrePixel),'Registration fixture does not match '+state);
            const marks=[{id:'mark',kind:'underline',x:source.x,y:source.y2,x2:source.x2,y2:source.y2,
              label:'ink',note:'',excerpt:'registration',sourceBox:source,labelLocation:location}];
            if (state==='clear') {
              const [mx,my]=mask;
              const manual={id:'teacher',kind:'underline',x:mx-.075,y:my,x2:mx+.075,y2:my,
                label:'',note:'private sidebar note',excerpt:''};
              const sheet=changePage(batch,0,{marks:[manual]});
              sheet.setup={...sheet.setup,confirmed:true};
              const proposal={basis:basisFor(sheet,0,'proof-image'),ink:[{mark:marks[0]}]};
              const signal=new AbortController().signal;
              const rendered=await jpegCanvas(await renderAnnotatedReviewPage(doc,sheet,0,proposal,signal));
              check(black(rgba(rendered,mask)) && blue(rgba(rendered,reference)),
                'Final redaction must cover teacher ink and the original after rotation');
              check(redInkIn(rendered,{x:mx+.05,y:my-.005,x2:mx+.07,y2:my+.005})>4,
                'The unmasked portion of the existing teacher annotation must be visible');
              check(redInkIn(rendered,location)>8,'The visual reviewer must see the proposed correction');
              if (!turn) {
                const next=await jpegCanvas(await renderAnnotatedReviewPage(doc,sheet,0,{...proposal,ink:[]},signal));
                check(redInkIn(next,location)===0,'A later pass must not contain withdrawn proposal ink');
                next.width=next.height=0;
              }
              rendered.width=rendered.height=0;
            }
            const approved=pageApproval(changePage(batch,0,{marks}),0);
            const description=(cropped?'CropBox':'MediaBox')+' '+angle+'° '+location.side+' '+state;
            const inspect=(canvas,mode) => {
              check(canvas.width===original.width && canvas.height===original.height,description+' raster dimensions');
              return measureInk(canvas,original,source,location,state,description+' '+mode);
            };
            const preview=await checkPreview(approved,canvas=>inspect(canvas,'preview'));
            for (const mode of ['annotated','red']) {
              const manifest=exportManifest(approved,doc.id,doc.infos,mode);
              const exported=await inspectPDF(await buildPDF(doc.pdf,manifest));
              try {
                const out=newBatch(exported.id,'result.pdf','upload',exported.infos).pages[0];
                check(out.meta.rotate===0 && Math.abs(out.meta.width-expected[0])<.02 &&
                  Math.abs(out.meta.height-expected[1])<.02,'Export geometry');
                const canvas=document.createElement('canvas');
                await makeRender(await exported.pdf.getPage(1),canvas,out,2).promise;
                check((mode==='annotated'?magenta:white)(rgba(canvas,mask)),'Original/export layer changed');
                const label=inspect(canvas,mode);
                check(label.every((n,i)=>Math.abs(n-preview[i])<.003),
                  description+' '+mode+' label differs from the preview');
                canvas.width=canvas.height=0;
              } finally { await exported.dispose(); }
            }
          }
          original.width=original.height=0;
          angles.push(angle);
          batch=rotatePage(batch,0);
        }
        return {angles,cropped};
      } finally { await doc.dispose(); }
    }, await makeSample(cropped));
    assert.deepEqual(result.angles, cropped ? [90,180,270,0] : [270,0,90,180]);
    console.log((cropped ? 'Offset CropBox' : 'Full MediaBox') + ': ' + result.angles.join('/') + '° passed');
  }
} finally {
  await browser?.close();
  await server.close();
}
