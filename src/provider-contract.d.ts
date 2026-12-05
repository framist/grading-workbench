/** Versioned, transport-free grading provider contract. No API key or PDF bytes. */
export interface Region {
  x: number;
  y: number;
  x2: number;
  y2: number;
}
import type { CorrectionFontRange } from './correctionFont';
export type ProofLayout = 'frontend' | 'ai';
export interface LabelLocation extends Region {
  side: 'inline' | 'above' | 'below' | 'left-margin' | 'right-margin';
  /** Points on a reference page 595.2756 points wide. */
  fontSize: number;
}
export interface ScoreSpot { x: number; y: number; scale?: number }
export interface PageGeometry {
  width: number;
  height: number;
  rotate: number;
  printSafe: boolean;
}
export interface Basis {
  batchId: string;
  pageId: string;
  sourceIndex: number;
  contextRevision: number;
  pageRevision: number;
  angle: number;
  geometry: PageGeometry;
  attemptId: string;
}
export interface Task {
  title: string;
  prompt: string;
  reviewGuidance?: string;
}
export interface Criterion {
  id: string;
  label: string;
  weight: number;
  guidance: string;
}
export interface Setup {
  /** Missing in older batches, where scoring is enabled. */
  scoringEnabled?: boolean;
  task: Task;
  rubric: Criterion[];
  region: Region;
  revision: number;
  confirmed: boolean;
  legacy: boolean;
}
export type EvidenceOrigin = 'local-geometry' | 'synthetic-fixture';
export interface Evidence {
  title: string;
  detail: string;
  origin: EvidenceOrigin;
}
export interface ScanReport {
  width: number;
  height: number;
  inkCoverage: number;
  contrast: number;
  borderInk: number;
  rotationHint: 'none' | 'check-quarter-turn' | 'unknown';
  quality: 'ok' | 'check' | 'poor';
  proposedRegion: Region | null;
  evidence: Evidence[];
}
export interface Mark extends Region {
  id: string;
  kind: 'underline' | 'strike' | 'circle' | 'note' | 'comment' | 'caret' | 'refine' | 'praise';
  /** Verified bounds of the original word(s), in the displayed page orientation. */
  sourceBox?: Region;
  /** Writable box on the oriented page. Null omits the paper label. Absent uses local layout. */
  labelLocation?: LabelLocation | null;
  /** Why a new AI correction has a null labelLocation. Older marks did not record this. */
  labelLocationIssue?: 'not-proposed' | 'invalid';
  /** Teacher's printed correction centre on the oriented page, at the existing reference size. */
  localLabelFontSize?: number;
  teacherLabel?: { x: number; y: number; fontSize: number };
  /** Teacher adjustment to a source-bound proofreading stroke, independent of its label. */
  teacherStrokeOffset?: { x: number; y: number };
  label: string;
  note: string;
  excerpt: string;
}
export interface Transcript {
  text: string;
  origin: 'synthetic-fixture' | 'model-crop' | 'model-page';
  review: string;
}
export interface CriterionSuggestion {
  id: string;
  points: number;
  reason: string;
}
export interface GradeSuggestion {
  score: number;
  breakdown: CriterionSuggestion[];
  review: string;
}
export interface InkSuggestion {
  mark: Mark;
  reason: string;
}
export interface AssistanceRequest {
  version: 1;
  /** Missing uses the frontend proof layout. */
  proofLayout?: ProofLayout;
  correctionFontRange?: CorrectionFontRange;
  basis: Basis;
  kind: 'demo' | 'photo' | 'upload';
  /** Local-only mask geometry for rejecting unsupported paper marks. */
  privacyMasks?: readonly Region[];
  /** Preserve a teacher's existing page comment on later reviews. */
  pageCommentPresent?: boolean;
  /** Local paper pixels and reserved marks. Never part of the provider payload or saved runs. */
  scorePaper?: import('./scorePlacement').ScorePaper;
  setup: Setup;
  maxScore: number;
  scan: ScanReport;
}
export interface AssistanceResult {
  version: 1;
  basis: Basis;
  provider: 'offline-assistant-v1' | 'openai-sol-v1' | 'openai-responses-v2';
  model?: string;
  requestedModel?: string;
  /** Present on new whole-page reviews. Older receipts predate task matching. */
  taskMatch?: 'match' | 'mismatch' | 'uncertain';
  taskEvidence?: string;
  usage?: import('./billing').Usage | null;
  scan: ScanReport;
  priority: 'normal' | 'review' | 'urgent';
  notes: string[];
  transcript: Transcript | null;
  grade: GradeSuggestion | null;
  ink: InkSuggestion[];
  scoreSpot: ScoreSpot | null;
}
export interface AssistanceProvider {
  run(request: AssistanceRequest, options?: { signal?: AbortSignal }): Promise<AssistanceResult>;
}
