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
  // Center coordinates are expressed in the unrotated CropBox, from top left.
  for (const [x, y, color] of [[0.17, 0.68, rgb(1,0,1)], [0.72, 0.26, rgb(0,0,1)]]) {
    page.drawRectangle({x:box.x + x*box.width - 10, y:box.y + (1-y)*box.height - 10,
      width:20, height:20, color});
  }
  return { encoded:Buffer.from(await sample.save()).toString('base64'), cropped, box };
}

const server = await createServer({server:{host:'127.0.0.1',port:0},logLevel:'error',
  optimizeDeps:{include:['pdf-lib','pdfjs-dist']}});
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
      const {assistedNew} = await import('/src/assistance.ts');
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
      async function jpegCanvas(url) {
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width=image.naturalWidth; canvas.height=image.naturalHeight;
        canvas.getContext('2d').drawImage(image,0,0);
        return canvas;
      }
      function strokeAt(canvas, [x,y]) {
        const cx = Math.round(x*canvas.width), cy = Math.round(y*canvas.height);
        const bytes = canvas.getContext('2d').getImageData(cx-2,cy-3,5,7).data;
        for (let i=0; i<bytes.length; i+=4) {
          if (bytes[i] > 125 && bytes[i] > bytes[i+1]+65 && bytes[i] > bytes[i+2]+65) return true;
        }
        return false;
      }
      try {
        let batch = assistedNew(newBatch(doc.id,'geometry.pdf','upload',doc.infos));
        batch.setup.scoringEnabled=false;
        check(doc.infos[0].printSafe === !cropped,'CropBox print eligibility');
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
          const marks=[{id:'mark',kind:'underline',x:reference[0]-.03,y:reference[1],
            x2:reference[0]+.03,y2:reference[1], label:'',note:'',excerpt:''}];
          const approved=pageApproval(changePage(batch,0,{marks}),0);
          for (const mode of ['annotated','red']) {
            if (cropped && mode==='red') {
              let denied=false;
              try { exportManifest(approved,doc.id,doc.infos,mode); } catch(e) {denied=e.message.includes('完整标准纸面');}
              check(denied,'Offset CropBox cannot be physically overprinted');
              continue;
            }
            const manifest=exportManifest(approved,doc.id,doc.infos,mode);
            const exported=await inspectPDF(await buildPDF(doc.pdf,manifest));
            try {
              const out=newBatch(exported.id,'result.pdf','upload',exported.infos).pages[0];
              check(out.meta.rotate===0 && Math.abs(out.meta.width-expected[0])<.02 &&
                Math.abs(out.meta.height-expected[1])<.02,'Export geometry');
              const canvas=document.createElement('canvas');
              await makeRender(await exported.pdf.getPage(1),canvas,out,2).promise;
              check((mode==='annotated'?magenta:white)(rgba(canvas,mask)),'Original/export layer changed');
              check(strokeAt(canvas,reference),'Teacher ink missed the reference');
              canvas.width=canvas.height=0;
            } finally { await exported.dispose(); }
          }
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
