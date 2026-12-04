import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

const fields = [
  'anchorId', 'bottom', 'certain', 'edit', 'issueId', 'left', 'line',
  'quote', 'reason', 'right', 'substitution', 'top', 'writing',
];

function checkBox(box) {
  assert.ok(Array.isArray(box) && box.length === 4);
  assert.ok(box.every(value => Number.isFinite(value) && value >= 0 && value <= 1));
  assert.ok(box[0] < box[2] && box[1] < box[3]);
}

// Inspect the body intercepted from the production browser. Only the approved JPEG,
// teacher's task and anonymous crop geometry belong in the grading request.
export function checkReviewPayload(body, context, scoring) {
  const allowed = scoring ? ['lineAnchors', 'maximum', 'rubric', 'task'] : ['lineAnchors', 'task'];
  assert.deepEqual(Object.keys(context).sort(), allowed);
  assert.deepEqual(Object.keys(context.task).sort(), ['prompt', 'title']);
  assert.equal(body.input[0].role, 'user');
  assert.equal(body.service_tier, 'default');
  assert.ok(!Object.hasOwn(body, 'tools'));
  const schema = body.text.format.schema;
  assert.equal(Object.hasOwn(schema.properties, 'breakdown'), scoring);
  assert.equal(Object.hasOwn(schema.properties, 'summary'), scoring);
  const correction = schema.properties.corrections.items;
  assert.equal(correction.additionalProperties, false);
  assert.deepEqual(correction.required.toSorted(), fields);
  assert.deepEqual(Object.keys(correction.properties).sort(), fields);
  assert.deepEqual(correction.properties.anchorId.type.toSorted(), ['null', 'string']);
  assert.ok(Array.isArray(context.lineAnchors));
  for (const [index, row] of context.lineAnchors.entries()) {
    assert.deepEqual(Object.keys(row).sort(), ['box', 'id', 'words']);
    assert.equal(row.id, 'L' + (index + 1));
    checkBox(row.box);
    assert.ok(Array.isArray(row.words));
    for (const word of row.words) {
      checkBox(word);
      assert.ok(word[0] >= row.box[0] && word[1] >= row.box[1] &&
        word[2] <= row.box[2] && word[3] <= row.box[3]);
    }
  }
  const coordinates = JSON.stringify(context.lineAnchors);
  return {hash:createHash('sha256').update(coordinates).digest('hex'), lineCount:context.lineAnchors.length};
}

export function checkRecordedGeometry(run, audit) {
  assert.equal(run.grounding.version, 1);
  assert.equal(run.grounding.hash, audit.hash);
  assert.equal(run.grounding.lineCount, audit.lineCount);
  assert.equal(createHash('sha256').update(run.grounding.coordinates).digest('hex'), audit.hash);
}
