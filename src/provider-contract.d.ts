/** Versioned, transport-free grading provider contract. No API key or PDF bytes. */
export interface Region {
  x: number;
  y: number;
  x2: number;
  y2: number;
}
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
export type ProofEdit = 'replace' | 'insert-before' | 'insert-after' | 'delete' | 'note';
export interface PendingInkSuggestion {
  id: string;
  edit: ProofEdit;
  /** One-based index in the transcript, independent of physical row IDs. */
  line: number;
  quote: string;
  substitution: string;
  reason: string;
  locationReason: string;
}
export interface Mark extends Region {
  /** Present only on proof marks with a verified or teacher-selected word box. */
  edit?: ProofEdit;
  target?: Region;
  id: string;
  kind: 'underline' | 'strike' | 'circle' | 'note';
  label: string;
  note: string;
  excerpt: string;
}
export interface Transcript {
  text: string;
  origin: 'synthetic-fixture' | 'model-crop';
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
  basis: Basis;
  kind: 'demo' | 'photo' | 'upload';
  setup: Setup;
  maxScore: number;
  scan: ScanReport;
  /** Numeric geometry derived only from the approved answer JPEG. */
  lineAnchors?: import('./lineAnchors').LineAnchors;
}
export interface AssistanceResult {
  version: 1;
  basis: Basis;
  provider: 'offline-assistant-v1' | 'openai-sol-v1' | 'openai-responses-v2';
  model?: string;
  requestedModel?: string;
  usage?: { input: number; output: number } | null;
  scan: ScanReport;
  priority: 'normal' | 'review' | 'urgent';
  notes: string[];
  transcript: Transcript | null;
  grade: GradeSuggestion | null;
  ink: InkSuggestion[];
  pendingInk?: PendingInkSuggestion[];
  /** Original words whose letter shapes must be checked before adopting a proposed score. */
  readingChecks?: string[];
  scoreSpot: { x: number; y: number } | null;
}
export interface AssistanceProvider {
  run(request: AssistanceRequest, options?: { signal?: AbortSignal }): Promise<AssistanceResult>;
}
