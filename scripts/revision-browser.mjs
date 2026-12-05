import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {prepareReview} from './drag-browser.mjs';
import {batchData, mockTransport} from './template-browser.mjs';

const hash = image => createHash('sha256').update(Buffer.from(image.split(',')[1],'base64')).digest('hex');
const destinations = [.35,.39,.43].map(top => ({side:'above',left:.63,right:.73,top,bottom:top+.02,fontSize:12}));

// Measure the JPEGs taken from actual outgoing requests, including the mask that
// was drawn with the normal UI. Scan only the interior to exclude JPEG ringing.
async function inspectProof(page,image,location) {
  return page.evaluate(async ({image,location}) => {
    const img = new Image();
    img.src = image;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width=img.width; canvas.height=img.height;
    const ctx=canvas.getContext('2d'); ctx.drawImage(img,0,0);
    const {data}=ctx.getImageData(0,0,img.width,img.height);
    let maskMax=0, red=0, labelRed=0;
    for(let y=0;y<img.height;y+=2) for(let x=0;x<img.width;x+=2) {
      const p=(y*img.width+x)*4, u=x/img.width, v=y/img.height;
      if(u>.13 && u<.18 && v>.11 && v<.16) maskMax=Math.max(maskMax,data[p],data[p+1],data[p+2]);
      if(data[p]>data[p+1]+40 && data[p]>data[p+2]+40) {
        red++;
        if(location && u>location.left && u<location.right && v>location.top-.004 && v<location.bottom+.004) labelRed++;
      }
    }
    return {size:[img.width,img.height],maskMax,red,labelRed};
  },{image,location});
}

export async function verifyRevisions({browser,origin,root}) {
  for (const {rounds,expectedPasses,unchanged,cancelAt} of [
    {rounds:1,expectedPasses:1}, {rounds:3,expectedPasses:3}, {rounds:3,expectedPasses:1,unchanged:true},
    {rounds:3,expectedPasses:2,cancelAt:2},
  ]) {
    const ctx=await browser.newContext({viewport:{width:1440,height:960},serviceWorkers:'block'});
    try {
      const page=await ctx.newPage();
      const transport=await mockTransport(ctx,origin,{singlePass:false});
      const pageComment = {text:'The ending connects back to the garden.',left:.12,top:.79,right:.51,bottom:.85};
      const newCommentBox = {left:.54,top:.88,right:.94,bottom:.95};
      let original, lastLocation;
      const images=[], hashes=[];
      await ctx.route('https://api.openai.com/v1/responses',async route => {
        const body=route.request().postDataJSON();
        const [text,image]=body.input[0].content;
        if(body.text.format.name==='essay_review') {
          assert.equal(original,undefined);
          original=image.image_url;
          return route.fallback();
        }
        assert.equal(body.text.format.name,'annotation_revision');
        assert.equal(body.store,false);
        assert.equal(body.input[0].content.length,2);
        assert.ok(images.length<expectedPasses,'Unexpected additional visual review');
        const {annotations}=JSON.parse(text.text);
        const target=annotations.find(a=>a.quote==='bring');
        const comment = annotations.find(a=>a.edit==='page-comment');
        assert.ok(target && comment && annotations.length===4);
        assert.equal(comment.text,pageComment.text);
        if (images.length) assert.deepEqual(comment.box,newCommentBox);
        if(lastLocation) assert.deepEqual(target.labelLocation,lastLocation,'Each round receives the preceding revised proposal');
        const imageHash=hash(image.image_url);
        assert.ok(imageHash!==hash(original) && !hashes.includes(imageHash),'Every pass must receive the updated annotation composite');
        images.push(image.image_url); hashes.push(imageHash);
        const usage={input_tokens:110+images.length,output_tokens:30};
        if (images.length===cancelAt)
          return route.fulfill({json:{status:'cancelled',model:body.model,service_tier:'default',usage}});
        lastLocation=destinations[images.length-1];
        const changes=unchanged ? [] : [{id:target.id,action:'adjust',sourceBox:null,gapX:null,labelLocation:lastLocation}];
        if (!unchanged && images.length === 1) changes.push({id:comment.id,action:'move-comment',box:newCommentBox});
        return route.fulfill({json:{status:'completed',model:body.model,service_tier:'default',
          usage,
          output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify({changes})}]}]}});
      });
      await prepareReview(page,transport,root,rounds,pageComment);
      transport.assertClean();
      const batch=await batchData(page,'Move ink.pdf');
      const run=batch.runs.at(-1), passes=run.visualReviews;
      assert.equal(run.reviewRounds,rounds);
      assert.equal(run.usage.input,32);
      assert.equal(images.length,expectedPasses);
      assert.deepEqual(passes.map(r=>r.imageHash),hashes);
      const raw=await inspectProof(page,original);
      for(const [i,image] of images.entries()) {
        assert.equal(passes[i].round,i+1);
        assert.equal(passes[i].status,i+1===cancelAt?'cancelled':unchanged?'unchanged':'changed');
        assert.equal(passes[i].sent,true);
        assert.equal(passes[i].usage.input,111+i);
        const measured=await inspectProof(page,image,destinations[i-1]);
        const commentBox = i ? newCommentBox : pageComment;
        const composite = await inspectProof(page,image,commentBox);
        const rawComment = await inspectProof(page,original,commentBox);
        assert.ok(composite.labelRed > rawComment.labelRed + 20,'The actual outgoing image must contain the page comment at its proposed position');
        assert.deepEqual(measured.size,raw.size);
        assert.ok(raw.maskMax<10 && measured.maskMax<10,'Redaction must remain opaque in every outgoing image');
        assert.ok(measured.red>raw.red+30,'Proof must contain visible red annotations');
        if(i) assert.ok(measured.labelRed>20,'The previous correction must appear at its new position in the next JPEG');
      }
      const comment = batch.pages[0].marks.find(mark=>mark.kind==='comment');
      assert.equal(comment.label,pageComment.text);
      assert.equal(comment.x,unchanged ? pageComment.left : newCommentBox.left);
      assert.equal(comment.y,unchanged ? pageComment.top : newCommentBox.top);
      const accepted=batch.pages[0].marks.find(mark=>mark.excerpt==='bring');
      assert.deepEqual(accepted,run.result.ink.find(s=>s.mark.id===accepted.id).mark);
      assert.equal(accepted.labelLocation.side,unchanged?'inline':'above');
      if(!unchanged) assert.equal(accepted.labelLocation.y,lastLocation.top);
    } finally { await ctx.close(); }
  }
}
