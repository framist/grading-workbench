import type { CorrectionFontRange } from './correctionFont';
import { displaySystemMessage } from './i18n.ts';
import type { Usage } from './billing';
import type { ServiceSpeed } from './responses';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { TemplateDraft } from './templateDraft';
import type {
  AssistanceResult,
  Basis,
  CriterionSuggestion,
  Mark,
  PageGeometry,
  ProofLayout,
  Region,
  ScoreSpot,
  Setup,
} from './provider-contract';

export type { Usage };
export type Kind = 'demo' | 'photo' | 'upload';
export type Point = Pick<Region, 'x' | 'y'>;
export type Tool = Mark['kind'] | 'select' | 'score';
export type Mode = 'annotated' | 'red';
export type JobStatus = 'queued' | 'running' | 'ready' | 'failed' | 'stale' | 'cancelled';
export interface Job {
  basis: Basis;
  status: JobStatus;
  error: string;
  result: AssistanceResult | null;
}
export type Disposition = 'adopted' | 'manual' | 'rejected';
export interface Decision {
  status: Disposition;
  attemptId: string | null;
  contextRevision: number;
  reason: string;
}
export interface Selections {
  score: boolean;
  scoreSpot: boolean;
  transcript: boolean;
  intake: boolean;
  transcriptText: string;
  scoreValue: number;
  ink: string[];
}
export interface ReviewOptions {
  reason?: string;
  selections?: Selections;
}
export interface Page {
  id: string;
  sourceIndex: number;
  reference: string;
  time: string;
  meta: PageGeometry;
  angle: number;
  /** Rectangles in the displayed page orientation, applied to outbound images only. */
  privacyMasks?: Region[];
  checked: boolean;
  revision: number;
  approvedRevision: number | null;
  score: number | null;
  scoreSpot: ScoreSpot | null;
  marks: Mark[];
  comment: string;
  aid: {
    scoreOrigin?: 'teacher' | 'model' | 'preset';
    job: Job | null;
    decision: Decision | null;
    transcript: string;
    criterionScores: CriterionSuggestion[] | null;
  };
}
export interface VisualReview {
  round: number;
  status: 'preparing' | 'sent' | 'changed' | 'unchanged' | 'failed' | 'cancelled';
  sent: boolean;
  imageHash?: string;
  usage?: Usage | null;
  model?: string;
  error?: string;
}
export interface Run {
  reviewRounds?: number;
  visualReviews?: VisualReview[];
  /** Set at the transport boundary; absent on older records. */
  sent?: boolean;
  /** Input reported separately when there is no complete usage receipt. */
  reportedInput?: number;
  proofLayout?: ProofLayout;
  correctionFontRange?: CorrectionFontRange;
  reasoningEffort?: string | null;
  /** Requested tier. The provider-reported tier, when available, belongs to usage. */
  serviceSpeed?: ServiceSpeed;
  decision?: Decision;
  usage?: Usage | null;
  basis: Basis;
  model: string;
  promptVersion: string;
  questionType: string;
  instructions?: string;
  setup: Setup | null;
  maximum: number | null;
  cropHash: string | null;
  inputScope?: 'whole-page' | 'text-only';
  maskCount?: number;
  startedAt: string | null;
  status: JobStatus;
  result: AssistanceResult | null;
  error: string;
}
export interface Batch {
  v: number;
  id: string;
  fileName: string;
  kind: Kind;
  maxScore: number;
  revision: number;
  pages: Page[];
  setup: Setup;
  instance?: string;
  runs?: Run[];
  displayTitle?: string;
  templateRuns?: TemplateRun[];
}
export interface TemplateRun {
  id: string;
  startedAt: string;
  requestedModel: string;
  reasoningEffort?: string | null;
  /** Requested tier. The provider-reported tier, when available, belongs to usage. */
  serviceSpeed?: ServiceSpeed;
  model?: string;
  promptVersion: string;
  instructions: string;
  pageIndex: number;
  sourceHash: string;
  instance?: string;
  batchRevision: number;
  setupRevision: number;
  pageRevision: number;
  angle: number;
  inputHash: string;
  cropHash: string | null;
  inputScope?: 'whole-page' | 'text-only';
  maskCount?: number;
  questionRegion: Region | null;
  answerRegion: Region | null;
  materials: string;
  status: 'running' | 'ready' | 'failed' | 'cancelled';
  usage?: Usage | null;
  draft?: TemplateDraft;
  error?: string;
  adoptedRevision?: number;
  adoptedSetup?: { value: SetupInput; maximum: number; at: string };
}
export interface Fixture {
  sourceIndex: number;
  question?: string;
  reference: string;
  time: string;
  marks: Mark[];
  score: number;
  scoreSpot: ScoreSpot | null;
  transcript: string;
  ai?: { model: string; summary: string; taskEvidence: string; notes: string[] };
  points: number[];
  reasons: string[];
}
export interface DocumentView {
  cameraScan?: boolean;
  id: string;
  pdf: PDFDocumentProxy;
  infos: PageGeometry[];
  fixture?: Fixture[];
  dispose(): Promise<void>;
}
export interface Manifest {
  id: string;
  revision: number;
  maxScore: number;
  mode: Mode;
  pages: Page[];
}
export type SetupInput = Pick<Setup, 'task' | 'rubric' | 'scoringEnabled'> & { region?: Region };
export type Progress = { done: number; total: number };
export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : displaySystemMessage('操作未完成，请重试。');

export type QueuePhase = 'queued' | 'sending' | 'waiting' | 'receiving' | 'completed' | 'failed' | 'cancelled';
export interface ReviewQueuePage {
  reviewRounds?: number;
  visualReviews?: VisualReview[];
  attemptId: string;
  sourceIndex: number;
  phase: QueuePhase;
  sent: boolean;
  reportedInput: number | null;
  visibleTokens: number | null;
  tokensPerSecond: number | null;
  usage: Usage | null;
}
export interface ReviewQueue {
  pages: ReviewQueuePage[];
  currentIndex: number;
  active: boolean;
}
