import { t } from './i18n.ts';
import { pageBox, markPosition, readCommentBox, readLabelLocation } from './interpret.ts';
import { touchesPrivacyMask } from './model.ts';
import type { AssistanceRequest, AssistanceResult, InkSuggestion, Mark, Region } from './provider-contract';

const invalid = () => new Error(t('批注复核的修改未通过校验。','The annotation revisions did not pass validation.'));
const record = (value:unknown): value is Record<string,unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const wireBox = (r:Region) => ({left:r.x,top:r.y,right:r.x2,bottom:r.y2});

function editKind(mark:Mark) {
  switch (mark.kind) {
    case 'underline': return 'replace';
    case 'refine': return 'optional';
    case 'praise': return 'praise';
    case 'strike': return 'delete';
    case 'caret': return mark.x < mark.sourceBox!.x ? 'insert-before' : 'insert-after';
    default: throw invalid();
  }
}

function sourceFootprint(mark:Mark, box:Region) {
  return mark.kind === 'caret'
    ? {...box,x:Math.min(box.x,mark.x),x2:Math.max(box.x2,mark.x)}
    : box;
}

// Send only this run's grounded draft proposals. Stored teacher marks, page notes,
// scores and the original unmasked scan do not belong in the textual payload.
export function annotationRevisionContext(previous:AssistanceResult, req:AssistanceRequest) {
  const lines = previous.transcript?.text.split('\n') ?? [];
  const annotations = previous.ink.map(({mark}) => {
    if (mark.kind === 'comment') return {id:mark.id, edit:'page-comment', text:mark.label, box:wireBox(mark)};
    const line = Number(/^ai-(\d+)-/.exec(mark.id)?.[1]);
    if (!mark.sourceBox || !mark.excerpt || !Number.isInteger(line) ||
        !lines[line-1]?.includes(mark.excerpt) || mark.teacherLabel || mark.teacherStrokeOffset ||
        touchesPrivacyMask(sourceFootprint(mark,mark.sourceBox),req.privacyMasks)) throw invalid();
    return {
      id:mark.id, line, edit:editKind(mark), quote:mark.excerpt, substitution:mark.label,
      sourceBox:wireBox(mark.sourceBox), gapX:mark.kind === 'caret' ? mark.x : null,
      labelLocation:mark.labelLocation ? {...wireBox(mark.labelLocation),side:mark.labelLocation.side,fontSize:mark.labelLocation.fontSize} : null,
    };
  });
  return {allowLabelMove:req.proofLayout === 'ai', annotations};
}

export function applyAnnotationRevision(previous:AssistanceResult, req:AssistanceRequest, value:unknown):InkSuggestion[] {
  if (!record(value) || Object.keys(value).length !== 1 || !Array.isArray(value.changes) ||
      value.changes.length > previous.ink.length) throw invalid();
  if (!value.changes.length) return previous.ink;
  const existing = new Map(previous.ink.map(suggestion => [suggestion.mark.id,suggestion]));
  const seen = new Set<string>();
  for (const change of value.changes) {
    if (!record(change) || typeof change.id !== 'string' || seen.has(change.id)) throw invalid();
    const item = existing.get(change.id);
    if (!item) throw invalid();
    seen.add(change.id);
    if (change.action === 'remove' && Object.keys(change).length === 2) {
      existing.delete(change.id);
      continue;
    }
    if (change.action === 'move-comment') {
      const box = readCommentBox(change.box, req.privacyMasks);
      if (item.mark.kind !== 'comment' || !box || Object.keys(change).length !== 3) throw invalid();
      existing.set(change.id, {...item, mark:{...item.mark, ...box}});
      continue;
    }
    if (change.action !== 'adjust' || Object.keys(change).length !== 5 || !item.mark.sourceBox) throw invalid();
    const mark = {...item.mark};
    if (change.sourceBox !== null) {
      if (!record(change.sourceBox)) throw invalid();
      const box = pageBox(change.sourceBox);
      const position = box && markPosition(editKind(mark),box,change.gapX,mark.excerpt);
      if (!box || !position || (req.scorePaper && req.scorePaper.surface.coverage(box) < .001)) throw invalid();
      Object.assign(mark,position,{sourceBox:box});
      if (touchesPrivacyMask(sourceFootprint(mark,box),req.privacyMasks)) throw invalid();
    } else if (change.gapX !== null) throw invalid();
    if (change.labelLocation !== null) {
      if (!mark.label || req.proofLayout !== 'ai') throw invalid();
      const placement = readLabelLocation(change.labelLocation,req.privacyMasks,req.correctionFontRange);
      if (!placement.labelLocation) throw invalid();
      mark.labelLocation = placement.labelLocation;
      delete mark.labelLocationIssue;
    }
    existing.set(change.id,{...item,mark});
  }
  return [...existing.values()];
}
