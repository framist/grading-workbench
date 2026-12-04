import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument,PDFName,PDFDict} from 'pdf-lib';

test('the public examples include five matching A4 pages and a transparent ink-only PDF',async()=>{
  const names=['practice.pdf','graded-example.pdf','red-example.pdf'];
  const docs=await Promise.all(names.map(async name=>PDFDocument.load(
    await readFile(new URL('../public/demo/'+name,import.meta.url)),{updateMetadata:false}
  )));
  assert.deepEqual(docs.map(d=>d.getPageCount()),[5,5,5]);
  for(let i=0;i<5;i++){
    for(const doc of docs){
      const page=doc.getPage(i), {width,height}=page.getSize();
      assert.ok(Math.abs(width-595.276)<.015 && Math.abs(height-841.890)<.015);
      assert.equal(page.getRotation().angle,0);
    }
    const ink=docs[2].getPage(i).node.Resources().lookup(PDFName.of('XObject'),PDFDict);
    assert.equal(ink.entries().length,1);
    assert.ok(docs[2].context.lookup(ink.entries()[0][1]).dict.has(PDFName.of('SMask')));
  }
});
