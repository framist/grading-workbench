import { showEditor } from './desk-layout.mjs';
import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {PDFDocument} from 'pdf-lib';
import {batchData, configure, mockTransport, practicePages, upload} from './template-browser.mjs';
import {placeInk} from './desk-layout.mjs';
import {canvasInkOverDark, canvasLabelInk, pdfLabelInk, practiceWords} from './label-pixels.mjs';
import {practiceScoreField} from './score-pixels.mjs';
import {expectErrorNotification} from './notifications-browser.mjs';

const button=(page,name)=>page.getByRole('button',{name,exact:true});
const field=(page,name)=>page.getByLabel(name,{exact:true});
const fileName='Move ink.pdf', model='gpt-6.2-sol';
const center=box=>({x:(box.left+box.right)/2,y:(box.top+box.bottom)/2});
const start=center(practiceWords.bring), destination=center(practiceWords.three);
const gapBeforeLeft=(practiceWords.had.right+practiceWords.left.left)/2;
const around=(p,dx=.055,dy=.021)=>({left:p.x-dx,right:p.x+dx,top:p.y-dy,bottom:p.y+dy});

function assertBoundsMatch(a,b,message) {
  assert.ok(a.bounds && b.bounds,message+' must contain ink on both surfaces');
  for (const edge of ['left','right','top','bottom']) {
    const tolerance=2/Math.min(a.width,b.width);
    assert.ok(Math.abs(a.bounds[edge]-b.bounds[edge])<tolerance,message+' disagrees on '+edge);
  }
}

async function dragBy(page,paper,handle,dx,dy) {
  await handle.scrollIntoViewIfNeeded();
  const target=await handle.boundingBox(), doc=await paper.boundingBox();
  const x=target.x+target.width/2,y=target.y+target.height/2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+dx*doc.width,y+dy*doc.height,{steps:8});
  await page.mouse.up();
}

async function clearSelection(page,paper) {
  await paper.click({position:{x:12,y:12}});
  await page.getByText('已保存到本机',{exact:true}).waitFor();
}

export async function prepareReview(page,transport,root,reviewRounds,pageComment = null) {
  await page.goto(root); await page.locator(".start-example").click();
  await button(page,'查看样卷的批阅要求').waitFor();
  await configure(page,model);
  await button(page,'设置').click();
  await page.locator('.advanced-settings > summary').click();
  await field(page,'改词排版').selectOption('ai');
  if (reviewRounds !== undefined) {
    const slider = field(page,'AI 批注复核轮数');
    assert.equal(await slider.inputValue(),'1');
    if (reviewRounds !== 1) await slider.fill(String(reviewRounds));
  }
  await button(page,'关闭').click();
  await upload(page,'Move ink',await practicePages([1]));
  await button(page,'填写题目与批阅要求').click();
  await field(page,'作业标题').fill('A Place to Learn');
  await field(page,'题目原文').fill('Continue the garden story. Use the two printed paragraph starters.');
  await field(page,'批阅重点与例外').fill('Review only the handwritten continuation.');
  await button(page,'使用练习用 25 分细则').click();
  await button(page,'确认批阅要求').click();
  const {setup}=await batchData(page,fileName);
  await button(page,'请 AI 先批').click();
  const preview=page.getByAltText('将发送的整页 JPEG');
  await preview.evaluate(img=>img.decode());
  const originalJPEG=await preview.getAttribute('src');
  await page.getByText('遮挡身份信息（可选）',{exact:true}).click();
  for (const [side,value] of [['左',12],['上',10],['右',19],['下',17]])
    await field(page,'遮挡'+side+'边界 (%)').fill(String(value));
  await button(page,'添加遮挡').click();
  await page.waitForFunction(src=>[...document.images].some(img=>img.alt==='将发送的整页 JPEG' && img.complete && img.src!==src),originalJPEG);
  await preview.evaluate(img=>img.decode());
  const response=transport.expect({model,format:'essay_review',setup,layoutMode:'ai',image:await preview.getAttribute('src'),result:{
    legible:true,taskMatch:'match',taskEvidence:'Both printed openings match the school garden story.',
    transcript:'dry. Everyone bring a bottle to water them. I kept\nHe had left three',
    summary:'The continuation uses a past-tense narrative.',pageComment,scoreLocation:practiceScoreField,uncertainties:[],
    breakdown:setup.rubric.map(item=>({id:item.id,points:item.weight-1,reason:'Synthetic review of this page.'})),
    corrections:[{source:'student',line:1,quote:'bring',substitution:'brought',context:'Everyone bring a bottle',
      edit:'replace',gapX:null,certain:true,reason:'Use the past tense in this sentence.',
      ...practiceWords.bring,
      labelLocation:{side:'inline',...around(start,.04,.009),fontSize:12}},
      {source:'student',line:2,quote:'left',substitution:'also',context:'He had left three',edit:'insert-before',gapX:gapBeforeLeft,
       certain:true,reason:'An optional connective before this verb.',...practiceWords.left,
       labelLocation:{side:'left-margin',...around({x:.14,y:.69},.04,.012),fontSize:10}},
      {source:'student',line:2,quote:'had',substitution:'',context:'He had left three',edit:'delete',gapX:null,
       certain:true,reason:'The simpler past tense also works in this sentence.',...practiceWords.had,labelLocation:null}],
  }});
  await button(page,'批阅 1 页').click();
  await response.arrived;
  await button(page,'采用所选建议').click();
  await showEditor(page);
  await page.locator('.mark-card').getByText('bring → brought',{exact:true}).waitFor();
  await button(page,/^(仅确认本页|确认本页)$/).last().click();
  await button(page,'导出整份作业').waitFor();
}

export async function verifyDrag({browser,origin,root,output}) {
  const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:960}});
  const transport=await mockTransport(ctx,origin);
  // Record the actual canvas font used for this fixture's words/scores. Never inspect requests.
  await ctx.addInitScript(()=>{
    window.inkFaceSamples=[];
    const fill=CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText=function(text,...args){
      if (this.fillStyle==='#ab323b' && (['brought','Check 核对'].includes(text) || /^\d+(\.\d+)?$/.test(text))) {
        const key=[this.canvas.isConnected?'screen':'export',text,this.font].join('|');
        if (!window.inkFaceSamples.includes(key)) window.inkFaceSamples.push(key);
      }
      return fill.call(this,text,...args);
    };
  });
  const page=await ctx.newPage();
  try {
    await prepareReview(page,transport,root);
    const paper=page.locator('.paper[data-ready="true"]'), ink=paper.locator('.paper-ink');
    const state=()=>batchData(page,fileName);
    const initial=await state(), original=initial.pages[0], mark=original.marks[0];
    assert.notEqual(original.approvedRevision,null);
    const viewport=page.getByLabel('扫描页预览区域',{exact:true});
    const scroll=()=>viewport.evaluate(el=>[el.scrollLeft,el.scrollTop]);
    for (let i=0;i<2;i++) await button(page,'放大').click();
    await paper.waitFor();
    const [left,top]=await scroll();
    const {x,y,dx,dy}=await viewport.evaluate(el=>{
      const box=el.getBoundingClientRect(), x=box.left+el.clientWidth*.54, y=box.top+el.clientHeight*.22;
      if (!document.elementFromPoint(x,y)?.matches('.paper-select')) throw Error('Start on paper away from ink controls');
      const dx=el.scrollWidth-el.clientWidth-el.scrollLeft>=72 ? -72 : 72;
      const dy=el.scrollHeight-el.clientHeight-el.scrollTop>=64 ? -64 : 64;
      return {x,y,dx,dy};
    });
    await page.mouse.move(x,y);
    for (const [endX,endY,expected] of [[x+dx,y+dy,[left-dx,top-dy]], [x,y,[left,top]]]) {
      await page.mouse.down();
      await page.mouse.move(endX,endY,{steps:8});
      await page.mouse.up();
      assert.deepEqual(await scroll(),expected,
        'Dragging blank paper pans both axes and preserves the offset after release');
    }
    for (let i=0;i<2;i++) await button(page,'缩小').click();
    await paper.waitFor();
    assert.deepEqual(await state(),initial,'Panning preserves the page confirmation, score, ink and revisions');
    assert.equal(mark.label,'brought');
    assert.equal(mark.labelLocation.side,'inline');
    assert.ok(original.scoreSpot && original.aid.criterionScores?.length);
    const priorityPage=page.locator('.page-card.current');
    const priorityTip=page.getByRole('tooltip').filter({hasText:'3 条纸面批注建议'});
    await priorityPage.hover();
    await priorityTip.waitFor({state:'attached'});
    await page.keyboard.press('Escape');
    await priorityTip.waitFor({state:'detached'});
    await priorityPage.focus();
    await priorityTip.waitFor({state:'attached'});
    await page.keyboard.press('Escape');
    const handle=button(paper,'移动改词 brought');
    const bring=practiceWords.bring;
    const sourceLine={left:bring.left-.004,top:bring.bottom-.002,right:bring.right+.004,bottom:bring.bottom+.005};
    const originalLine=await canvasLabelInk(ink,sourceLine);
    assert.ok(originalLine.total>=3,'The original bring underline must be visible');
    await dragBy(page,paper,handle,destination.x-start.x,destination.y-start.y);
    await clearSelection(page,paper);
    const moved=(await state()).pages[0];
    const {teacherLabel,...unchanged}=moved.marks[0];
    assert.ok(teacherLabel,'Dragging the painted AI word must persist a teacher label position');
    assert.ok(Math.abs(teacherLabel.x-destination.x)<.004 && Math.abs(teacherLabel.y-destination.y)<.004);
    assert.equal(teacherLabel.fontSize,12);
    assert.deepEqual(unchanged,mark,'Moving the lettering must preserve the model rectangle, source box, symbol and comment');
    assert.deepEqual(moved.aid,original.aid);
    assert.equal(moved.approvedRevision,null,'Moving paper ink requires teacher confirmation again');
    assert.equal((await canvasLabelInk(ink,sourceLine)).redHash,originalLine.redHash,'Source underline must stay anchored');
    const overWriting=await canvasInkOverDark(ink,around(teacherLabel));
    assert.ok(overWriting.collisions>0,'Teacher can place the correction directly over original handwriting');
    await handle.focus();
    await page.keyboard.press('ArrowRight');
    await page.getByText('已保存到本机',{exact:true}).waitFor();
    const nudged=(await state()).pages[0].marks[0].teacherLabel;
    assert.ok(nudged.x>teacherLabel.x && nudged.x-teacherLabel.x<.03);
    assert.equal(nudged.y,teacherLabel.y);
    await page.keyboard.press('Control+z');
    await page.getByText('已保存到本机',{exact:true}).waitFor();
    assert.deepEqual((await state()).pages[0].marks,moved.marks,'Undo restores only the last nudge');
    await handle.focus();
    await page.keyboard.press('ArrowRight');
    await page.getByText('已保存到本机',{exact:true}).waitFor();
    const beforeBlocked=(await state()).pages[0];
    await dragBy(page,paper,handle,.155-nudged.x,.135-nudged.y);
    await expectErrorNotification(page,'这里有隐私遮挡');
    assert.deepEqual((await state()).pages[0],beforeBlocked,'A drop on a redaction must not change the page or revision');
    await button(page,'关闭提示').click();

    const movedStrokes=[];
    const initialStrokes=(await state()).pages[0].marks;
    for (const [kind,dx,dy] of [['underline',-.08,.07],['caret',.09,-.05],['strike',-.06,.09]]) {
      const originalMark=initialStrokes.find(m=>m.kind===kind);
      assert.ok(originalMark,'The real parser should have produced '+kind);
      const grip=paper.locator('.ink-move-target[data-kind="stroke"]').and(paper.locator('[data-mark-id="'+originalMark.id+'"]'));
      await dragBy(page,paper,grip,dx,dy);
      await clearSelection(page,paper);
      const after=(await state()).pages[0].marks.find(m=>m.id===originalMark.id);
      const {teacherStrokeOffset,...preserved}=after;
      assert.deepEqual(preserved,originalMark,'Dragging the '+kind+' must preserve both original and teacher lettering');
      assert.ok(Math.abs(teacherStrokeOffset.x-dx)<.004 && Math.abs(teacherStrokeOffset.y-dy)<.004);
      const r=around({x:(after.x+after.x2)/2+dx,y:(after.y+after.y2)/2+dy},Math.abs(after.x2-after.x)/2+.008,.009);
      const pixels=await canvasLabelInk(ink,r);
      assert.ok(pixels.total>=3,'Moved '+kind+' must leave visible ink');
      movedStrokes.push({kind,teacherStrokeOffset,r,pixels});
    }
    assert.equal((await canvasLabelInk(ink,sourceLine)).total,0,'Teacher moved the underline separately from the word');

    const score=paper.locator('.ink-move-target[data-kind="score"]');
    await dragBy(page,paper,score,-.23,.095);
    await clearSelection(page,paper);
    const changed=await state(), spot=changed.pages[0].scoreSpot;
    assert.equal(changed.pages[0].score,original.score);
    assert.equal(spot.scale,original.scoreSpot.scale);
    assert.ok(Math.abs(spot.x-original.scoreSpot.x+.23)<.004 && Math.abs(spot.y-original.scoreSpot.y-.095)<.004);
    assert.deepEqual(changed.runs,initial.runs);
    assert.deepEqual(changed.pages[0].aid,original.aid);

    await placeInk(page,'文字',[11,27],[26,31],'Check 核对');
    await button(page,'选择').click();
    const note=paper.locator('.ink-move-target[data-kind="mark"]');
    await note.waitFor();
    const beforeNote=(await state()).pages[0].marks.find(m=>m.kind==='note');
    await dragBy(page,paper,note,.17,-.06);
    await clearSelection(page,paper);
    const movedNote=(await state()).pages[0].marks.find(m=>m.kind==='note');
    assert.equal(movedNote.label,'Check 核对');
    for (const [edge,delta] of [['x',.17],['y',-.06],['x2',.17],['y2',-.06]])
      assert.ok(Math.abs(movedNote[edge]-beforeNote[edge]-delta)<.004,'Wrong note translation on '+edge);
    await button(page,'总评').click();
    const paperBox = await paper.boundingBox();
    await paper.click({position:{x:paperBox.width*.12,y:paperBox.height*.82}});
    const editor = field(page,'卷面总评');
    await editor.fill('结尾呼应了开头。\nGive the reader a concrete detail about the garden.');
    await button(page,'总评').click();
    assert.equal(await editor.inputValue(),'结尾呼应了开头。\nGive the reader a concrete detail about the garden.');
    await clearSelection(page,paper);
    const saved=(await state()).pages[0];
    const comments = saved.marks.filter(m=>m.kind==='comment');
    assert.equal(comments.length,1);
    const commentRegion = {left:comments[0].x,top:comments[0].y,right:comments[0].x2,bottom:comments[0].y2};
    assert.ok(Math.abs(commentRegion.left-.12)<.004 && Math.abs(commentRegion.top-.82)<.004);
    assert.deepEqual(saved.marks[0],changed.pages[0].marks[0]);
    await page.reload();
    await paper.waitFor();
    assert.deepEqual((await state()).pages[0].marks,saved.marks);
    assert.deepEqual((await state()).pages[0].scoreSpot,spot);
    const letterRegion=around(nudged), scoreRegion={left:spot.x-.03,top:spot.y-.03,right:spot.x+.12,bottom:spot.y+.06};
    const screenLetter=await canvasLabelInk(ink,letterRegion), screenScore=await canvasLabelInk(ink,scoreRegion);
    const noteRegion={left:.26,top:.18,right:.44,bottom:.26}, screenNote=await canvasLabelInk(ink,noteRegion);
    const screenComment=await canvasLabelInk(ink,commentRegion);
    assert.ok(screenComment.total>50,'The restored multiline page comment has visible ink');
    const renderedSource=await canvasLabelInk(ink,sourceLine);
    assert.equal(renderedSource.total,0);
    await paper.screenshot({path:resolve(output,'dragged-correction-and-score.png')});
    await button(page,/^(仅确认本页|确认本页)$/).last().click();
    let layerHash;
    for (const [action,name] of [['下载 PDF','annotated'],['仅导出红笔','ink-only']]){
      await button(page,'导出整份作业').click();
      const wait=page.waitForEvent('download');
      await button(page,action).click();
      const file=await wait;
      await file.saveAs(resolve(output,'dragged-'+name+'.pdf'));
      const pdf=await PDFDocument.load(await readFile(await file.path()));
      assertBoundsMatch(screenLetter,pdfLabelInk(pdf,0,letterRegion),name+' moved correction');
      assertBoundsMatch(screenScore,pdfLabelInk(pdf,0,scoreRegion),name+' moved score');
      assertBoundsMatch(screenNote,pdfLabelInk(pdf,0,noteRegion),name+' moved teacher note');
      assertBoundsMatch(screenComment,pdfLabelInk(pdf,0,commentRegion),name+' multiline page comment');
      assert.equal(pdfLabelInk(pdf,0,sourceLine).total,0,name+' should not duplicate the moved underline');
      for (const {kind,r,pixels} of movedStrokes)
        assertBoundsMatch(pixels,pdfLabelInk(pdf,0,r),name+' '+kind);
      const digest=pdfLabelInk(pdf).redHash;
      if (layerHash) assert.equal(digest,layerHash);
      layerHash=digest;
    }
    const fonts=await page.evaluate(()=>({faces:[...document.fonts].map(f=>({family:f.family,weight:f.weight,status:f.status})),
      chineseReady:document.fonts.check('14px "Workbench Kai"','核对'),samples:window.inkFaceSamples}));
    for (const weight of ['400','700'])
      assert.ok(fonts.faces.some(f=>f.family.includes('Workbench Kalam') && f.weight===weight && f.status==='loaded'));
    assert.ok(fonts.chineseReady && fonts.faces.some(f=>f.family.includes('Workbench Kai') && f.status==='loaded'),
      'A note using common Chinese characters must load the bundled Chinese handwriting face');
    for (const surface of ['screen','export'])
      for (const text of ['brought','Check 核对',String(original.score)])
        assert.ok(fonts.samples.some(item=>item.startsWith(surface+'|'+text+'|') && item.includes('Workbench Kalam')),
          'Missing handwritten '+surface+' '+text);
    assert.equal(transport.audit.length,1);
    transport.assertClean();
    await writeFile(resolve(output,'drag-evidence.json'),JSON.stringify({original:mark.labelLocation,teacherLabel:nudged,
      sourceLine,redPixels:overWriting.redPixels,pixelsOverOriginalInk:overWriting.collisions,
      strokes:movedStrokes.map(({kind,teacherStrokeOffset})=>({kind,teacherStrokeOffset})),
      originalScore:original.scoreSpot,teacherScore:spot,fonts,layerHash,interceptedPosts:transport.audit.length},null,2));
  } finally {await ctx.close();}
}
