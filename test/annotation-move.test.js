import test from 'node:test';
import assert from 'node:assert/strict';
import {markOk} from '../src/model.ts';
import {moveAnnotation,moveTargets} from '../src/annotationMove.ts';

const aspect=1.4;
const mark={id:'proof',kind:'caret',x:.3,x2:.3,y:.4,y2:.4,label:'to',note:'',excerpt:'keep',
  sourceBox:{x:.31,y:.35,x2:.39,y2:.4},
  labelLocation:{side:'above',x:.28,y:.31,x2:.32,y2:.34,fontSize:8}};
const page={score:18.5,scoreSpot:{x:.61,y:.1,scale:.85},marks:[mark]};
const stroke=[{x:120,y:330},{x:125,y:325},{x:130,y:330}];
const placement={stroke,label:{text:'to',bounds:{x:162,y:210,x2:183,y2:220},scale:.8}};
const placements=new Map([[mark.id,placement]]);
const targets=moveTargets(page,placements,aspect,true);
const get=kind=>targets.find(t=>t.kind===kind);

test('each adopted part moves independently without changing model evidence, text size, or teacher score',()=>{
  const target=get('label'),delta={x:.04,y:.03};
  const a=moveAnnotation(page,target,delta,aspect).patch.marks[0];
  assert.equal(a.teacherLabel.fontSize,8);
  assert.ok(Math.abs(a.teacherLabel.x-((target.bounds.x+target.bounds.x2)/2+delta.x))<1e-12);
  assert.deepEqual({...a,teacherLabel:undefined},{...mark,teacherLabel:undefined});
  assert.equal(markOk(a),true);
  const nudge=moveAnnotation({...page,marks:[a]},target,{x:.001,y:0},aspect).patch.marks[0];
  assert.equal(nudge.teacherLabel.y,a.teacherLabel.y);
  assert.equal(nudge.teacherLabel.x,a.teacherLabel.x+.001);
  const b=moveAnnotation({...page,marks:[a]},get('stroke'),delta,aspect).patch.marks[0];
  assert.deepEqual(b.teacherStrokeOffset,delta);
  assert.equal(markOk(b),true);
  assert.deepEqual({...b,teacherStrokeOffset:undefined},{...a,teacherStrokeOffset:undefined});
  const c=moveAnnotation({...page,marks:[b]},get('stroke'),{x:-.02,y:.01},aspect).patch.marks[0];
  assert.deepEqual(c.teacherStrokeOffset,{x:.02,y:.04});
  assert.equal(mark.teacherStrokeOffset,undefined);
  assert.equal(mark.teacherLabel,undefined);
  assert.deepEqual(moveAnnotation(page,get('score'),delta,aspect).patch,
    {scoreSpot:{x:page.scoreSpot.x+delta.x,y:page.scoreSpot.y+delta.y,scale:.85}});
  assert.ok(!moveTargets(page,placements,aspect,false).some(t=>t.kind==='score'));
});

test('hide unpainted marks, reject private/off-page footprints and invalid stored overrides',()=>{
  assert.deepEqual(moveTargets(page,new Map([[mark.id,{stroke:[],label:null}]]),aspect,false),[]);
  for(const kind of ['label','stroke','score']) {
    const target=get(kind),d={x:.02,y:.015};
    const mask={x:target.bounds.x+d.x,y:target.bounds.y+d.y,x2:target.bounds.x2+d.x,y2:target.bounds.y2+d.y};
    assert.deepEqual(moveAnnotation({...page,privacyMasks:[mask]},target,d,aspect),{error:'mask'});
    assert.deepEqual(moveAnnotation(page,target,{x:-.9,y:0},aspect),{error:'edge'});
  }
  assert.equal(markOk({...mark,teacherStrokeOffset:{x:Infinity,y:.2}}),false);
  assert.equal(markOk({...mark,teacherLabel:{x:-.1,y:.4,fontSize:8}}),false);
  assert.equal(markOk({...mark,teacherLabel:{x:.4,y:.4,fontSize:42}}),false);
});

test('manual diagonal marks keep direction and dimensions; page notes and hand circles stay independent',()=>{
  const manual={id:'x',kind:'strike',x:.6,y:.3,x2:.45,y2:.35,note:'',label:'',excerpt:''};
  const p={...page,marks:[manual]};
  const t=moveTargets(p,null,aspect,false)[0],d={x:.1,y:.04};
  assert.equal(t.kind,'mark');
  const [out]=moveAnnotation(p,t,d,aspect).patch.marks;
  assert.deepEqual(out,{...manual,x:.7,y:.3+.04,x2:.45+.1,y2:.35+.04});
  assert.equal(markOk(out),true);
});
