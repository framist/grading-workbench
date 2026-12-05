
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  newBatch, changePage, pageApproval, approved, applyProposal, setMaxScore, rotatePage,
  correctionBounds, exportManifest, validateBinding, displaySize, displayAngle, setPrivacyMasks
} from '../src/model.ts';

const a4={width:595.2756,height:841.8898,rotate:0,printSafe:true};
const preRotated={width:720,height:520,rotate:90,printSafe:true};
const cropped={width:92,height:140,rotate:0,printSafe:false};
const pdfId='first-content-hash';
const line={id:'a',kind:'underline',x:.32,y:.37,x2:.45,y2:.37,label:'',note:'check',excerpt:'word'};
const batch=(meta=[a4,preRotated])=>newBatch(pdfId,'review.pdf','upload',meta);
const verified=(b,i,score=20,extra={})=>pageApproval(changePage(b,i,{score,...extra}),i);
const spot={x:.8,y:.1};

test('checks that the document bytes, index and visible page geometry match each bound record',()=>{
  const b=batch();
  assert.doesNotThrow(()=>validateBinding(b,pdfId,[a4,preRotated]));
  assert.throws(()=>validateBinding(b,'same name but different PDF',[a4,preRotated]),/不匹配/);
  assert.throws(()=>validateBinding({...b,pages:[...b.pages].reverse()},pdfId,[a4,preRotated]),/身份、顺序/);
  assert.throws(()=>validateBinding(b,pdfId,[a4,a4]),/纸面尺寸/);
});
test('requires every current teacher revision, and edits revoke the confirmation',()=>{
  let b=batch();
  assert.throws(()=>pageApproval(b,0),/分数/);
  b=verified(b,0,0,{scoreSpot:spot});
  assert.equal(approved(b.pages[0],25),true);
  assert.throws(()=>exportManifest(b,pdfId,[a4,preRotated],'annotated'),/1 页/);
  b=verified(b,1,21.5,{scoreSpot:spot});
  const captured=exportManifest(b,pdfId,[a4,preRotated],'red');
  assert.deepEqual(captured.pages.map(p=>p.sourceIndex),[0,1]);
  b=changePage(b,0,{score:19});
  assert.equal(captured.pages[0].score,0);
  assert.equal(approved(b.pages[0],25),false);
  assert.throws(()=>exportManifest(b,pdfId,[a4,preRotated],'red'),/1 页/);
  b=setMaxScore(b,17);
  assert.equal(b.pages[0].score,null);
  assert.equal(approved(b.pages[1],b.maxScore),false);
});
test('an inconsistent stored confirmation needs a fresh teacher decision before export', () => {
  const b = verified(batch([a4]), 0, 10, {scoreSpot:spot});
  const inconsistent = {...b, pages:[{...b.pages[0], checked:false}]};
  assert.equal(approved(inconsistent.pages[0], inconsistent), false);
  for (const mode of ['annotated', 'red'])
    assert.throws(() => exportManifest(inconsistent, pdfId, [a4], mode), /确认/);
  const confirmed = pageApproval(inconsistent, 0);
  assert.equal(approved(confirmed.pages[0], confirmed), true);
  assert.equal(exportManifest(confirmed, pdfId, [a4], 'red').pages.length, 1);
});
test('both export modes keep visible page geometry and leave unplaced scores off the paper',()=>{
  let b=batch([a4,cropped]);
  b=verified(b,0,16);
  b=verified(b,1,21,{scoreSpot:spot});
  for (const mode of ['annotated', 'red']) {
    const manifest=exportManifest(b,pdfId,[a4,cropped],mode);
    assert.deepEqual(manifest.pages.map(p=>p.meta),[a4,cropped]);
    assert.deepEqual(manifest.pages.map(p=>p.scoreSpot),[null,spot]);
    assert.equal(manifest.pages[0].score,16);
  }
  assert.throws(()=>exportManifest(b,pdfId,[a4,a4],'red'),/不匹配/);
});
test('manual rotation clears previous orientation confirmation and never silently moves ink',()=>{
  let b=verified(batch(),1);
  assert.equal(displayAngle(b.pages[1]),90);
  b=rotatePage(b,1);
  assert.equal(displayAngle(b.pages[1]),180);
  assert.deepEqual(displaySize(b.pages[1]),{width:520,height:720});
  assert.equal(b.pages[1].checked,false);
  assert.equal(approved(b.pages[1],25),false);
  b=changePage(b,1,{marks:[line]});
  assert.throws(()=>rotatePage(b,1),/先移除/);
  b=changePage(b,0,{scoreSpot:spot});
  assert.throws(()=>rotatePage(b,0),/先移除/);
});
test('the proposal seam rejects wrong pages, stale revision, teacher work, and untrusted geometry',()=>{
  const b=batch(),p=b.pages[0];
  const proposal={pageId:p.id,baseRevision:p.revision,geometry:p.meta,angle:0,score:19,scoreSpot:spot,marks:[line]};
  const applied=applyProposal(b,0,proposal);
  assert.equal(applied.pages[0].marks.length,1);
  assert.equal(applied.pages[0].checked,false);
  assert.equal(applied.pages[0].approvedRevision,null);
  assert.throws(()=>applyProposal(b,1,proposal),/其他页/);
  assert.throws(()=>applyProposal(b,0,{...proposal,geometry:preRotated}),/其他页/);
  assert.throws(()=>applyProposal(b,0,{...proposal,marks:[{...line,x:-1}]}),/无效/);
  assert.throws(()=>applyProposal(b,0,{...proposal,marks:[line,line]}),/重复/);
  assert.throws(()=>applyProposal(applied,0,proposal),/过时/);
  assert.throws(()=>applyProposal(applied,0,{...proposal,baseRevision:applied.pages[0].revision}),/教师进度/);
});
test('point marks fit within the allowed region at paper edges',()=>{
  assert.equal(correctionBounds('underline',{x:.5,y:.5},{x:.503,y:.501}),null);
  assert.deepEqual(correctionBounds('score',{x:.99,y:1},{x:.99,y:1}),{x:.87,y:.94});
  const n=correctionBounds('note',{x:.99,y:1},{x:.99,y:1});
  assert.ok(Object.values(n).every(x=>x>=0&&x<=1));
  assert.ok(n.x2>n.x&&n.y2>n.y);
});

test('feedback pages require a teacher decision and export only marks for photos and cropped pages', () => {
  const off = { ...batch([a4]), setup: { scoringEnabled: false } };
  assert.equal(approved(off.pages[0], off), false);
  assert.equal(approved({...off.pages[0], checked:true}, off), false);
  assert.throws(() => exportManifest(off, pdfId, [a4], 'annotated'), /确认/);
  const confirmed = pageApproval(off, 0);
  assert.ok(approved(confirmed.pages[0], confirmed));
  assert.equal(exportManifest(confirmed, pdfId, [a4], 'red').pages[0].scoreSpot, null);
  const scored = verified(off, 0, 17, { scoreSpot: spot });
  for (const mode of ['red', 'annotated']) {
    const exported = exportManifest(scored, pdfId, [a4], mode);
    assert.equal(exported.pages[0].score, null);
    assert.equal(exported.pages[0].scoreSpot, null);
  }
  assert.equal(scored.pages[0].score, 17);
  assert.deepEqual(scored.pages[0].scoreSpot, spot);
  assert.equal(exportManifest({ ...scored, kind:'photo' }, pdfId, [a4], 'red').pages[0].score, null);
  const unsafe = pageApproval({ ...batch([cropped]), setup: off.setup }, 0);
  assert.deepEqual(exportManifest(unsafe, pdfId, [cropped], 'red').pages[0].meta, cropped);
});

test('privacy masks are page-local, included in revision checks, copied and rotated with the displayed paper', () => {
  const base = verified(batch([a4,preRotated]),1,17);
  const first = {x:.125,y:.25,x2:.375,y2:.75};
  const masks = [first];
  const withMask = setPrivacyMasks(base,1,masks);
  assert.equal(base.pages[1].privacyMasks,undefined);
  assert.equal(withMask.pages[0],base.pages[0]);
  assert.ok(withMask.pages[1].revision > base.pages[1].revision);
  assert.equal(approved(withMask.pages[1],withMask),false);
  assert.equal(setPrivacyMasks(withMask,1,[{...first}]),withMask);
  assert.notEqual(withMask.pages[1].privacyMasks[0],first);
  const once = rotatePage(withMask,1);
  assert.deepEqual(once.pages[1].privacyMasks,[{x:.25,y:.125,x2:.75,y2:.375}]);
  const fullTurn = rotatePage(rotatePage(rotatePage(once,1),1),1);
  assert.deepEqual(fullTurn.pages[1].privacyMasks,[first]);
  assert.doesNotThrow(()=>validateBinding(once,pdfId,[a4,preRotated]));
  assert.deepEqual(setPrivacyMasks(once,1,[]).pages[1].privacyMasks,[]);
  for (const invalid of [null,[null],[{...first,x:-.01}],[{...first,y2:NaN}],[{...first,x2:first.x}]]) {
    assert.throws(()=>setPrivacyMasks(base,1,invalid),/遮挡/);
    assert.throws(()=>changePage(base,1,{privacyMasks:invalid}),/遮挡/);
    const damaged={...base,pages:[base.pages[0],{...base.pages[1],privacyMasks:invalid}]};
    assert.throws(()=>validateBinding(damaged,pdfId,[a4,preRotated]),/遮挡/);
  }
});
