import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument} from 'pdf-lib';

test('the practice batch contains five upright A4 scans',async()=>{
  const bytes=await readFile(new URL('../public/demo/practice.pdf',import.meta.url));
  const pdf=await PDFDocument.load(bytes,{updateMetadata:false});
  assert.equal(pdf.getPageCount(),5);
  for(const page of pdf.getPages()){
    const {width,height}=page.getSize();
    assert.ok(Math.abs(width-595.276)<.015 && Math.abs(height-841.890)<.015);
    assert.equal(page.getRotation().angle,0);
  }
});
