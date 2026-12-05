import { createRoot } from 'react-dom/client';
import { installPressFeedback } from './pressFeedback';
import { displaySystemMessage, getLocale, t, useLocale } from './i18n';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  Layers3,
  Minus,
  PenLine,
  Plus,
  RotateCw,
  ScanLine,
  Sparkles,
} from 'lucide-react';
import { DeskFrame } from './DeskFrame';
import { DeskLibrary } from './DeskLibrary';
import { Notifications } from './Notifications';
import { SiteSettings } from './SiteSettings';
import { hasTutorialVideos, TutorialPanel } from './TutorialPanel';
import { readCorrectionFontRange, saveCorrectionFontRange } from './correctionFont';
import { readProofLayout, writeProofLayout } from './proofLayout';
import { readReviewRounds, writeReviewRounds } from './reviewRounds';
import { MobileDeskNav } from './MobileDeskNav';
import { builtin, builtinDisplay } from './catalog';
import { useDesk } from './useDesk';
import { useAssistant } from './useAssistant';
import { ConnectionPanel, ReviewRequestPanel } from './ApiPanels';
import { TemplatePanel } from './TemplatePanel';
import { TemplateHistory } from './TemplateHistory';
import { ICONS, Modal, PageRail, Paper, Review, type PaperProof } from './Workspace';
import { SuggestionPanel } from './Assistant';
import { planBatchAdoption, suggestionDraftKey, type SuggestionDrafts } from './batchAdoption';
import { RunHistory } from './RunHistory';
import { queueCaption, QueueAnnouncement, ReviewQueuePanel } from './ReviewQueuePanel';
import {
  approved,
  BASE_TOOLS,
  PAGE_COMMENT_ID,
  touchesPrivacyMask,
  toolLabel,
  displayAngle,
  displaySize,
  exportManifest,
  pageApproval,
  rotatePage,
  sourceTitle,
  setPrivacyMasks,
} from './model.ts';
import { batchReviewSummary, decide, gateMessage, jobDisplay, markedChange } from './assistance.ts';
import { buildPDF, calibrationPDF, download } from './pdf.ts';
import { getSource } from './store';
import type { Mark, Region } from './provider-contract';
import { messageOf, type Page, type Tool, type Mode, type SetupInput } from './types';
import './style.css';
import './assist.css';
import './desk.css';
import './immersive.css';
import './immersive-mobile.css';
import './queue.css';
import './motion.css';
import './paper-desk.css';

const PhotoImport = lazy(() => import('./PhotoImport').then(module => ({ default: module.PhotoImport })));
type Dialog =
  | 'import'
  | 'scan'
  | 'site-settings'
  | 'tutorial'
  | 'connect'
  | 'setup'
  | 'assist'
  | 'review-pages'
  | 'export'
  | 'manage'
  | null;
const millimetres = (points: number) => (points * 25.4 / 72).toLocaleString(getLocale(), {maximumFractionDigits: 1});
function App() {
  useLocale();
  useEffect(installPressFeedback, []);
  const [correctionFontRange, setCorrectionFontRange] = useState(readCorrectionFontRange);
  const [proofLayout, setProofLayout] = useState(readProofLayout);
  const [reviewRounds, setReviewRounds] = useState(readReviewRounds);
  const desk = useDesk(),
    ai = useAssistant(desk, { proofLayout, reviewRounds, correctionFontRange });
  const { session, busy, pending, index, notify, commit } = desk,
    batch = session?.batch,
    doc = session?.doc,
    p = batch?.pages[index];
  const builtIn = session && builtin(session.key);
  const photoSource = batch?.kind === 'photo' || !!doc?.cameraScan;
  const displayName = builtIn ? builtinDisplay(builtIn).title : batch?.displayTitle ?? sourceTitle(batch?.fileName ?? '');
  const [modal, setModal] = useState<Dialog>(null),
    [afterSetup, setAfterSetup] = useState(false),
    [afterConnect, setAfterConnect] = useState<'grade' | 'template' | null>(null);
  const [screen, setScreen] = useState('paper'),
    [tool, setTool] = useState<Tool>('select'),
    [zoom, setZoom] = useState(1);
  const [paperProof, setPaperProof] = useState<PaperProof | null>(null);
  const [paperToolsOpen, setPaperToolsOpen] = useState(false);
  const [selection, setSelection] = useState<string | null>(null),
    [pageReady, setPageReady] = useState(false);
  const inkHistory = useRef<{ before: Page; after: Page }[]>([]);
  useEffect(() => { inkHistory.current = []; }, [doc, batch?.instance, index, p?.angle]);
  const file = useRef<HTMLInputElement>(null);
  const [suggestionDrafts] = useState<SuggestionDrafts>(() => new Map());
  const [decisionFooter, setDecisionFooter] = useState<HTMLDivElement | null>(null);
  const unavailable = desk.blocked ? t('本机保存有冲突，请刷新后重新打开批次。', 'Local changes conflict. Refresh and reopen the batch.') : busy ? displaySystemMessage(busy) : busy;
  const interact = !unavailable;
  const job = batch ? jobDisplay(batch, index) : null,
    n = batch?.pages.filter((v) => approved(v, batch)).length ?? 0;
  const confirmedLabel = t(`${n} 页均已确认`, n === 1 ? '1 page confirmed' : `${n} pages confirmed`);
  const canExport = !!batch && n === batch.pages.length && !pending && interact;
  const exportTodo = modal === 'export' && batch
    ? batch.pages.filter(page => !approved(page, batch) || !!gateMessage(batch, page)) : [];
  const nonstandardPage = batch?.pages.find((v) => !v.meta.printSafe);
  const missingScoreSpot = batch?.setup.scoringEnabled !== false && batch?.pages.some((v) => v.score !== null && !v.scoreSpot);
  const mixedIssues = batch ? batchReviewSummary(batch).mixed.length : 0;
  useEffect(() => {
    setPageReady(false);
    setPaperProof(null);
    setSelection(null);
    setTool('select');
    setPaperToolsOpen(false);
    setZoom(1);
    setScreen('paper');
    setModal(open => open === 'site-settings' || open === 'tutorial' ? open : null);
  }, [doc, batch?.instance]);
  function choose(i: number) {
    if (i !== index && batch && i >= 0 && i < batch.pages.length) {
      desk.choose(i);
      setPageReady(false);
      setSelection(null);
      setTool('select');
      setScreen('paper');
    }
  }
  function adoptAllSuggestions() {
    if (!batch || !interact) return;
    const adopted: { pageId: string; attempt: string }[] = [];
    const saved = commit(current => {
      if (desk.live.current?.doc !== doc || current.instance !== batch.instance) return current;
      const plan = planBatchAdoption(current, suggestionDrafts);
      adopted.push(...plan.adoptedPages);
      return plan.batch;
    });
    if (!saved || !adopted.length) return;
    for (const {pageId, attempt} of adopted) {
      const key = suggestionDraftKey(batch, pageId);
      if (suggestionDrafts.get(key)?.attempt === attempt) suggestionDrafts.delete(key);
    }
    notify(t(`已采用 ${adopted.length} 页建议。`, `Applied suggestions for ${adopted.length} ${adopted.length === 1 ? 'page' : 'pages'}.`));
  }
  function nextReview() {
    if (!batch) return;
    for (let j = 1; j <= batch.pages.length; j++) {
      const i = (index + j) % batch.pages.length;
      if (!approved(batch.pages[i], batch)) {
        choose(i);
        break;
      }
    }
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      const editingText = e.target instanceof HTMLElement &&
        (e.target.isContentEditable || !!e.target.closest('input,textarea,select'));
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey && !e.altKey &&
          !editingText && !e.defaultPrevented && !e.isComposing && !modal && interact) {
        const last = inkHistory.current.at(-1);
        const current = desk.live.current;
        if (!last || !p || !current || current.doc !== doc) return;
        const marksChanged = last.before.marks !== last.after.marks;
        const spotChanged = last.before.scoreSpot !== last.after.scoreSpot;
        const latest = current.batch.pages[index];
        if (latest.id !== last.after.id || latest.angle !== last.after.angle ||
            (marksChanged && latest.marks !== last.after.marks) ||
            (spotChanged && latest.scoreSpot !== last.after.scoreSpot)) {
          inkHistory.current = [];
          return;
        }
        e.preventDefault();
        if (commit(b => markedChange(b,index,{
          ...(marksChanged && {marks:last.before.marks}),
          ...(spotChanged && {scoreSpot:last.before.scoreSpot}),
        }))) {
          inkHistory.current.pop();
          setSelection(null);
        }
        return;
      }
      if (
        !batch ||
        busy ||
        modal ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        (e.target instanceof Element &&
          e.target.closest('input,textarea,select,button,[contenteditable="true"]'))
      )
        return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        choose(index + (e.key === 'ArrowRight' ? 1 : -1));
      }
      if (e.key === 'Escape') setTool('select');
      if (e.key === '[' || e.key === ']')
        setZoom((z) => Math.max(0.75, Math.min(1.75, z + (e.key === ']' ? 0.25 : -0.25))));
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [index, batch, busy, modal, interact, doc]);
  function change(patch: Partial<Page>, expected = p) {
    return commit(b => {
      const before = b.pages[index];
      if (desk.live.current?.doc !== doc || before !== expected)
        throw new Error(t('本页已更新，请重新选择批注。','This page changed. Select the annotation again.'));
      const next = markedChange(b,index,patch);
      const after = next.pages[index];
      if (before.marks !== after.marks || before.scoreSpot !== after.scoreSpot) {
        inkHistory.current.push({before,after});
        if (inkHistory.current.length > 100) inkHistory.current.shift();
      }
      return next;
    });
  }
  function editPageComment() {
    setSelection(PAGE_COMMENT_ID);
    setTool('select');
    setScreen('review');
    requestAnimationFrame(() => document.getElementById('page-comment-text')?.focus());
  }
  function addMark(m: Mark) {
    if (m.kind === 'comment' && p) {
      if (p.marks.some(mark => mark.kind === 'comment')) {
        editPageComment();
        return true;
      }
      if (touchesPrivacyMask(m, p.privacyMasks)) {
        notify(t('请在遮挡区外放置总评。', 'Place the page comment outside redacted areas.'), true);
        return false;
      }
      m = { ...m, id: PAGE_COMMENT_ID };
    }
    if (!p || p.marks.length >= 100) {
      notify(t('每页最多可添加 100 条纸面批注。', 'Each page can have up to 100 ink annotations.'), true);
      return false;
    }
    if (!change({ marks: [...p.marks, m] })) return false;
    if (m.kind === 'comment') editPageComment();
    else {
      setSelection(m.id);
      if (m.kind === 'note' || (m.kind === 'caret' && !m.label)) setScreen('review');
    }
    return true;
  }
  function settings(thenReview = false) {
    setAfterSetup(thenReview);
    setModal('setup');
  }
  function confirmSetup(v: SetupInput, max: number, requestId?: string) {
    const current = desk.live.current;
    if (!current || current.doc !== doc || current.batch !== batch)
      throw new Error(t('批次已更新，请重新打开任务与模板。', 'The batch has changed. Reopen Task and template.'));
    const adopted = ai.templates.adopt(current.batch, v, max, requestId);
    if (commit(() => adopted)) {
      ai.stop();
      if (v.scoringEnabled === false && tool === 'score') setTool('select');
      if (afterSetup && !ai.connected) {
        setAfterConnect('grade');
        setModal('connect');
      } else setModal(afterSetup ? 'review-pages' : null);
    } else throw new Error(t('本机保存未完成，请关闭面板查看保存状态。', 'The local save is incomplete. Close this panel to check its status.'));
  }
  function changeMasks(pageIndex: number, masks: Region[]) {
    if (!batch || desk.live.current?.doc !== doc || desk.live.current?.batch.instance !== batch.instance) return false;
    return commit((current) => setPrivacyMasks(current, pageIndex, masks));
  }
  function beginReview() {
    if (!batch?.setup.confirmed) settings(true);
    else if (!ai.connected) {
      setAfterConnect('grade');
      setModal('connect');
    } else setModal('review-pages');
  }
  function openReviewForm() {
    setScreen('review');
    requestAnimationFrame(() =>
      document.getElementById('review-panel')?.scrollIntoView({ block: 'nearest' }),
    );
  }
  function nextStep() {
    if (!batch || !p) return null;
    if (n === batch.pages.length)
      return { label: t('导出已确认批次', 'Export confirmed batch'), act: startExport };
    if (!batch.setup.confirmed)
      return {
        label: batch.kind === 'upload' ? t('设置任务与模板', 'Set up task and template') : t('查看固定任务草案', 'View sample task draft'),
        act: () => settings(),
      };
    if (ai.progress)
      return {
        status: t(`已处理 ${ai.progress.done} / ${ai.progress.total} 页`, `Processed ${ai.progress.done} of ${ai.progress.total} ${ai.progress.total === 1 ? 'page' : 'pages'}`),
        label: t('查看批阅进度', 'View grading progress'),
        act: () => setModal('assist'),
      };
    if (approved(p, batch))
      return {
        label: t('前往待复核页', 'Go to next page for review'),
        act: nextReview,
      };
    if (
      p.aid.decision?.contextRevision === batch.setup.revision &&
      (!job || p.aid.decision.attemptId === job.basis.attemptId || job.status === 'stale')
    )
      return { label: t('核对本页记录', 'Review this page'), act: openReviewForm };
    if (job?.status === 'ready' && job.result?.taskMatch && job.result.taskMatch !== 'match') {
      return {
        status: job.result.taskMatch === 'mismatch' ? t(`第 ${index + 1} 页与批次任务不匹配`, `Page ${index + 1} does not match the batch task`) : t(`第 ${index + 1} 页的题目待核对`, `Check the task on page ${index + 1}`),
        label: t('核对本页与批次任务', 'Check page against task'),
        act: () => setModal('assist'),
      };
    }
    if (job?.status === 'ready' || job?.status === 'failed')
      return {
        status: job.status === 'failed' ? t('本页批阅失败', 'Grading failed for this page') : undefined,
        label: job.status === 'ready' ? t('复核批阅建议', 'Review suggestions') : t('查看失败原因', 'View error details'),
        act: () => setModal('assist'),
      };
    return { label: t('开始 AI 批阅', 'Start AI grading'), act: beginReview };
  }
  const step = nextStep();
  const queuePanel = ai.queue && <ReviewQueuePanel queue={ai.queue} parallelism={ai.parallelism}
    onParallelismChange={ai.setParallelism} onStop={ai.stop} onDismiss={ai.dismissQueue} />;
  const creditBalance = ai.source === 'managed' ? ai.credit.balance ?? undefined : undefined;
  const reviewRequest = ai.connected && batch && doc && (
    <ReviewRequestPanel
      key={ai.connectionVersion}
      model={ai.model}
      reasoningEffort={ai.config.current.reasoningEffort}
      serviceSpeed={ai.serviceSpeed}
      creditBalance={creditBalance}
      parallelism={ai.parallelism}
      reviewRounds={reviewRounds}
      onParallelismChange={ai.setParallelism}
      batch={batch}
      doc={doc}
      index={index}
      onSetup={() => settings(true)}
      onChangeMasks={changeMasks}
      onStart={(pages) => {
        if (!pages.some((page) => page.index === index) && pages.length) choose(pages[0].index);
        setModal('assist');
        void ai.run(pages);
      }}
    />
  );
  function startExport() {
    setModal('export');
  }
  function reviewForExport(page: Page) {
    if (!batch) return;
    setModal(null);
    choose(page.sourceIndex);
    openReviewForm();
    requestAnimationFrame(() => {
      const score = document.getElementById('teacher-score');
      const confirm = document.getElementById('confirm-teacher-page');
      if (score instanceof HTMLInputElement && (page.score === null || !score.validity.valid)) score.focus();
      else if (confirm instanceof HTMLButtonElement && !confirm.disabled) confirm.focus();
      else document.getElementById('review-panel')?.focus();
    });
  }
  async function getCalibration() {
    if (!p?.meta.printSafe) return;
    const { width, height } = displaySize(p);
    try {
      if (Math.min(width, height) < 170) throw new Error(t('纸面过小，无法生成可靠的校准页。', 'This page is too small for a calibration sheet.'));
      download(await calibrationPDF(width, height), t('套印校准页-仅用废纸.pdf', 'overprint-calibration-scrap-paper-only.pdf'));
    } catch (e) {
      notify(messageOf(e), true);
    }
  }
  function savePDF(mode: Mode) {
    if (!session || !interact) return;
    setModal(null);
    void desk.operation(t('正在生成 PDF…', 'Generating PDF…'), async () => {
      const current = desk.live.current;
      if (!current || current.doc !== session.doc) throw new Error(t('批次已切换。', 'The active batch has changed.'));
      const saved = (await getSource(current.key))?.batch,
        b = current.batch;
      if (saved?.revision !== b.revision || saved.instance !== b.instance)
        throw new Error(t('保存版本不一致，请刷新后再导出。', 'The saved version has changed. Refresh before exporting.'));
      const manifest = exportManifest(b, current.doc.id, current.doc.infos, mode);
      if (b.pages.some((page) => gateMessage(b, page))) throw new Error(t('请先完成每页的人工复核。', 'Complete the teacher review for every page before exporting.'));
      const suffix = mode === 'red' ? t('红色套印', 'ink-overlay') : t('带批注', 'annotated');
      download(await buildPDF(current.doc.pdf, manifest), `${sourceTitle(b.fileName)}-${suffix}.pdf`);
      notify(t('PDF 已生成，可在下载列表查看。', 'PDF ready. See your downloads.'));
    });
  }
  return (
    <>
      <DeskFrame busy={!!busy} screen={batch || busy ? screen : 'library'} resizable={!!batch && !!doc}>
        <DeskLibrary
          current={session?.key ?? null}
          batches={desk.batches}
          busy={!!busy}
          onOpen={(key) => {
            desk.select(key);
            if (key === session?.key) setScreen('paper');
          }}
          onImport={() => setModal('import')}
          onManage={() => setModal('manage')}
          saveStatus={desk.blocked ? 'conflict' : pending ? 'saving' : session ? 'saved' : null}
          toolsAvailable={!!batch}
          canEdit={interact}
          onSettings={() => {
            setAfterConnect(null);
            setModal('site-settings');
          }}
          onTutorial={hasTutorialVideos ? () => setModal('tutorial') : undefined}
          onSetup={() => settings()}
          onExport={startExport}
        >
          {batch && doc && (
            <PageRail
              doc={doc}
              batch={batch}
              index={index}
              onSelect={(i) => {
                choose(i);
                setScreen('paper');
              }}
              onNext={() => {
                nextReview();
                setScreen('paper');
              }}
              panelHidden={false}
            />
          )}
        </DeskLibrary>
        {session && batch && doc && p && (
          <>
            <section
              id="desk-paper"
              className="desk-paper stage panel"
              data-tools-open={paperToolsOpen}
              aria-label={t('纸面工作区', 'Paper workspace')}
            >
              <header className="stage-head batch-heading">
                <div className="stage-title">
                  <ScanLine size={18} />
                  <div>
                    <h2 title={batch.fileName}>
                      {displayName}
                    </h2>
                  </div>
                </div>
                <div className="sheet-controls">
                  <button
                    type="button"
                    className="paper-tool-toggle outline"
                    aria-label={t('批注工具', 'Annotation tools')}
                    aria-controls="paper-tools"
                    aria-expanded={paperToolsOpen}
                    onClick={() => setPaperToolsOpen((open) => !open)}
                  >
                    <PenLine size={15} />
                    {t('批注', 'Annotate')}
                  </button>
                  <button
                    className="icon-button"
                    type="button"
                    aria-label={t('上一页', 'Previous page')}
                    disabled={index === 0 || !!busy}
                    onClick={() => choose(index - 1)}
                  >
                    <ChevronLeft size={18} />
                  </button>
                  <span className="sheet-index">
                    {String(index + 1).padStart(2, '0')} <i>/</i>{' '}
                    {String(batch.pages.length).padStart(2, '0')}
                  </span>
                  <button
                    className="icon-button"
                    type="button"
                    aria-label={t('下一页', 'Next page')}
                    disabled={index === batch.pages.length - 1 || !!busy}
                    onClick={() => choose(index + 1)}
                  >
                    <ChevronRight size={18} />
                  </button>
                </div>
              </header>
              <div id="paper-tools" className="toolbar" role="group" aria-label={t('批注工具', 'Annotation tools')}>
                <div className="tools-left">
                  <div className="ink-tools" role="group" aria-label={t('选取批注工具', 'Select an annotation tool')}>
                    {Object.keys(BASE_TOOLS).map(id => {
                      const label = toolLabel(id as Tool);
                      if (id === 'score' && batch.setup.scoringEnabled === false) return null;
                      const Icon = ICONS[id as Tool];
                      return (
                        <button
                          type="button"
                          key={id}
                          className={tool === id ? 'tool active' : 'tool'}
                          aria-pressed={tool === id}
                          aria-label={label}
                          title={id==='select' ? t('选择并拖动纸面批注','Select and drag annotations on the page') : label}
                          onClick={() => {
                            if (id === 'comment' && p.marks.some(m => m.kind === 'comment')) {
                              editPageComment();
                              return;
                            }
                            setTool(id as Tool);
                            setSelection(null);
                          }}
                          disabled={!interact}
                        >
                          <Icon size={17} />
                          <span>{label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="tools-right">
                  <button
                    type="button"
                    aria-label={t('顺时针旋转 90 度', 'Rotate 90 degrees clockwise')}
                    title={t('顺时针旋转 90°', 'Rotate 90° clockwise')}
                    className="icon-button"
                    onClick={() => {
                      if (commit((b) => rotatePage(b, index))) setPageReady(false);
                    }}
                    disabled={!interact}
                  >
                    <RotateCw size={16} />
                  </button>
                  <span className="tool-divider" />
                  <button
                    type="button"
                    aria-label={t('缩小', 'Zoom out')}
                    className="icon-button"
                    onClick={() => setZoom((z) => Math.max(0.75, z - 0.25))}
                    disabled={zoom <= 0.75}
                  >
                    <Minus size={15} />
                  </button>
                  <span className="zoom">{Math.round(zoom * 100)}%</span>
                  <button
                    type="button"
                    aria-label={t('放大', 'Zoom in')}
                    className="icon-button"
                    onClick={() => setZoom((z) => Math.min(1.75, z + 0.25))}
                    disabled={zoom >= 1.75}
                  >
                    <Plus size={15} />
                  </button>
                </div>
              </div>
              <Paper
                key={session.key + (batch.instance ?? '') + p.id + ':' + p.angle}
                doc={doc}
                p={p}
                batch={batch}
                tool={tool}
                zoom={zoom}
                selected={selection}
                onSelect={setSelection}
                onMark={addMark}
                onMove={(before,patch) => change(patch,before)}
                onScore={(position) => {
                  change({ scoreSpot: position });
                  setTool('select');
                }}
                onReady={setPageReady}
                onProof={setPaperProof}
                onError={(m) => notify(m, true)}
                disabled={!interact}
              />
              <div className="stage-foot">
                <span>
                  {photoSource
                    ? t('照片原始比例', 'Original photo proportions')
                    : `${millimetres(displaySize(p).width)} × ${millimetres(displaySize(p).height)} mm`}
                  {displayAngle(p) !== 0 && ` · ${displayAngle(p)}°`}
                </span>
              </div>
              {step && (
                <button
                  type="button"
                  className="paper-next primary"
                  disabled={!interact}
                  aria-label={ai.queue?.active ? t('查看批阅进度', 'View grading progress') : undefined}
                  onClick={ai.queue?.active ? () => setModal('assist') : step.act}
                >
                  <Sparkles size={16} />
                  <span className="action-label"><span className="marker-text">{ai.queue?.active ? queueCaption(ai.queue) : step.label}</span></span>
                  <ArrowRight size={15} />
                </button>
              )}
            </section>
            <section id="desk-review" className="desk-review" aria-label={t('AI 助手与教师复核', 'AI assistant and teacher review')}>
              {!modal && queuePanel}
              {step && !ai.queue?.active && (
                <div className="workflow-next">
                  <div className="desk-assistant-heading assistant-heading">
                    <Sparkles size={20} aria-hidden="true" />
                    <h2>{t('AI 助手', 'AI assistant')}</h2>
                  </div>
                  {step.status && <span role="status">{step.status}</span>}
                  {step.act !== openReviewForm && (!batch.setup.confirmed || approved(p, batch)) && (
                    <button
                      type="button"
                      className="primary next-step"
                      disabled={!interact}
                      onClick={step.act}
                    >
                      <span className="action-label"><span className="marker-text">{step.label}</span></span>
                      <ArrowRight size={16} />
                    </button>
                  )}
                  {batch.setup.confirmed && <button type="button" className="primary next-step" disabled={!interact || !!ai.progress} onClick={beginReview}>
                    <span className="action-label"><span className="marker-text">{t('开始 AI 批阅', 'Start AI grading')}</span></span><ArrowRight size={16} />
                  </button>}
                </div>
              )}
              <Review
                placements={pageReady && paperProof?.page === p && paperProof.doc === doc &&
                  paperProof.scoringEnabled === (batch.setup.scoringEnabled !== false) ? paperProof.placements : null}
                key={session.key + (batch.instance ?? '') + p.id}
                p={p}
                batch={batch}
                selected={selection}
                onSelect={setSelection}
                change={change}
                onAssistant={() => setModal('assist')}
                job={job}
                queueActive={!!ai.progress}
                ready={pageReady}
                unavailable={unavailable}
                onSetup={() => settings()}
                onApprove={() => commit((b) => {
                  const blocker = gateMessage(b, b.pages[index], !!ai.progress);
                  if (blocker) throw new Error(blocker);
                  return pageApproval(b, index);
                })}
                onReopen={() => change({ checked: false })}
                next={nextReview}
                interact={interact}
                panelHidden={false}
              />
            </section>
            <MobileDeskNav
              screen={screen}
              onScreen={setScreen}
              page={index + 1}
              total={batch.pages.length}
            />
          </>
        )}
      </DeskFrame>
      <input
        className="visually-hidden"
        type="file"
        tabIndex={-1}
        accept="application/pdf,.pdf"
        aria-label={t('选择批改 PDF', 'Choose a PDF to grade')}
        ref={file}
        onChange={(e) => {
          const chosen = e.target.files?.[0];
          e.target.value = '';
          if (chosen) desk.upload(chosen);
        }}
      />
      {!modal && <QueueAnnouncement queue={ai.queue} />}
      {modal === 'tutorial' && <Modal name={t('新手视频', 'Video guide')} wide onClose={() => setModal(null)}>
        <TutorialPanel />
      </Modal>}
      {modal === 'import' && <Modal name={t('上传新批次', 'Upload batch')} onClose={() => setModal(null)}>
        <footer className="assist-actions">
          <button className="outline" onClick={() => file.current?.click()}><FileText size={16}/> {t('选择 PDF', 'Choose PDF')}</button>
          <button className="primary" onClick={() => setModal('scan')}><ScanLine size={16}/> {t('拍照扫描', 'Scan with camera')}</button>
        </footer>
      </Modal>}
      {modal === 'scan' && <Modal name={t('拍照扫描', 'Scan with camera')} wide onClose={() => { if (!desk.busy) setModal(null); }}>
        <Suspense fallback={<p role="status">{t('正在加载扫描工具…', 'Loading scanner…')}</p>}>
          <PhotoImport upload={desk.upload}/>
        </Suspense>
      </Modal>}
      <Notifications notice={desk.notice} busy={busy} modal={modal}
        dismiss={id => desk.setNotice(current => current?.id === id ? null : current)} />
      {modal === 'manage' && session && batch && (
        <Modal
          name={builtin(session.key) ? t('重置内置工作副本', 'Reset built-in working copy') : t('删除本机批次', 'Delete local batch')}
          onClose={() => setModal(null)}
        >
          <p>
            {t(`将清除「${builtIn ? displayName : batch.fileName}」在本浏览器的分数、批注和模型记录。`, `This clears the scores, annotations and model runs for “${builtIn ? displayName : batch.fileName}” in this browser.`)}
            {builtin(session.key) ? t('重新打开时将从内置原稿开始。', 'Reopening the batch starts from the built-in original.') : t('本机原文件保留。', 'The original file on your device will be kept.')}
          </p>
          <footer className="assist-actions">
            <button autoFocus className="outline" onClick={() => setModal(null)}>
              {t('取消', 'Cancel')}
            </button>
            <button
              className="primary danger"
              onClick={() => {
                setModal(null);
                desk.remove(session.key);
              }}
            >
              {builtin(session.key) ? t('确认重置工作副本', 'Reset working copy') : t('确认删除批次', 'Delete batch')}
            </button>
          </footer>
        </Modal>
      )}
      {modal === 'site-settings' && (
        <SiteSettings
          config={ai.preferencesReady ? ai.config.current : undefined}
          credit={ai.credit}
          queueActive={!!ai.queue?.active}
          parallelism={ai.parallelism}
          onParallelismChange={ai.setParallelism}
          correctionFontRange={correctionFontRange}
          onFontRangeChange={value => { setCorrectionFontRange(value); saveCorrectionFontRange(value); }}
          proofLayout={proofLayout}
          reviewRounds={reviewRounds}
          onReviewRoundsChange={value => { setReviewRounds(value); writeReviewRounds(value); }}
          onProofLayoutChange={value => {
            setProofLayout(value);
            writeProofLayout(value);
          }}
          onSave={async next => {
            await ai.configure(next);
            setModal(open => open === 'site-settings' ? null : open);
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'connect' && (
        <Modal
          name={t('配置 AI 助手', 'Configure AI assistant')}
          onClose={() => setModal(afterConnect === 'template' ? 'setup' : null)}
        >
          <ConnectionPanel
            config={ai.preferencesReady ? ai.config.current : undefined}
            credit={ai.credit}
            onSave={async c => {
              await ai.configure(c);
              setModal(open => open !== 'connect' ? open :
                afterConnect === 'template'
                  ? 'setup'
                  : afterConnect === 'grade' && batch
                    ? 'review-pages'
                    : null,
              );
            }}
            onClear={async next => {
              await ai.configure(next);
              setModal(open => open !== 'connect' ? open : afterConnect === 'template' ? 'setup' : null);
            }}
          />
        </Modal>
      )}
      {(modal === 'setup' || (modal === 'connect' && afterConnect === 'template')) && batch && doc && (
        <Modal name={t('任务与模板', 'Task and template')} wide onClose={() => setModal(null)}>
          <TemplatePanel
            key={batch.instance ?? doc.id}
            batch={batch}
            doc={doc}
            index={index}
            model={ai.model}
            reasoningEffort={ai.config.current.reasoningEffort}
            serviceSpeed={ai.serviceSpeed}
            connectionVersion={ai.connectionVersion}
            connected={ai.connected}
            creditBalance={creditBalance}
            siteCredits={ai.source === 'managed' && ai.credit.status === 'available'}
            onConnect={() => {
              setAfterConnect('template');
              setModal('connect');
            }}
            onChangeMasks={changeMasks}
            onGenerate={(source, i, signal) => {
              if (ai.progress) throw new Error(t('当前批阅仍在进行，请等候完成或在 AI 助手中停止本轮。', 'Grading is in progress. Wait for it to finish or stop the run in the AI assistant.'));
              return ai.templates.generate(source, i, signal);
            }}
            onConfirm={confirmSetup}
            onClose={() => setModal(null)}
          />
          <TemplateHistory batch={batch} />
        </Modal>
      )}
      {(modal === 'assist' || modal === 'review-pages') && batch && doc && p && (
        <Modal name={t('AI 助手', 'AI assistant')} wide footerRef={modal === 'assist' ? setDecisionFooter : undefined} onClose={() => setModal(null)}>
          {modal === 'review-pages' ? reviewRequest || <>
            {ai.source === 'managed' && ai.credit.status === 'available' && <p role="status">
              {t('请用卡密登录后再批阅。', 'Sign in with an access code to grade using site credits.')}
            </p>}
            <button className="primary" onClick={beginReview}>{t('配置 AI 助手', 'Configure AI assistant')}</button>
          </> : <>
            <QueueAnnouncement queue={ai.queue} />
            {queuePanel}
            <SuggestionPanel
              footer={decisionFooter}
              drafts={suggestionDrafts}
              hasOnlineQueue={!!ai.queue}
              doc={doc}
              batch={batch}
              p={p}
              job={job}
              queue={ai.progress}
              onRun={() => void ai.run()}
              onStop={ai.stop}
              onDecide={(status, options) => commit(b => decide(b, index, status, options))}
              onAdoptAll={adoptAllSuggestions}
              onPrev={() => choose(index - 1)}
              onNext={() => choose(index + 1)}
              onClose={() => {
                setModal(null);
                setScreen('review');
              }}
              onSetup={() => settings()}
            />
            <RunHistory batch={batch} index={index} active={!!ai.progress} />
          </>}
        </Modal>
      )}
      {modal === 'export' && batch && (
        <Modal name={t('导出批次', 'Export batch')} onClose={() => setModal(null)}>
          {exportTodo.length > 0 ? (
            <div>
              <p className="modal-warn action-hint" id="export-help"><span className="marker-text">{t(`导出前还有 ${exportTodo.length} 页待确认。`, `${exportTodo.length} ${exportTodo.length === 1 ? "page still needs" : "pages still need"} confirmation before export.`)}</span></p>
              <button className="outline compact" type="button" onClick={() => reviewForExport(exportTodo[0])}>
                {t(`去复核第 ${exportTodo[0].sourceIndex + 1} 页`, `Review page ${exportTodo[0].sourceIndex + 1}`)}
              </button>
            </div>
          ) : (
            <p className="modal-good">
              <Check size={16} /> {confirmedLabel}
            </p>
          )}
          {exportTodo.length === 0 && (unavailable || pending > 0) &&
            <p id="export-help" className="action-hint" role="status"><span className="marker-text">{unavailable || t('正在保存本批复核记录，保存完成后可下载。', 'Saving reviews. Downloads will be ready when the save finishes.')}</span></p>}
          <div className="export-option">
            <FileText size={22} />
            <div>
              <strong>{t('带批注的扫描件', 'Annotated scans')}</strong>
              <small>{t('原卷和批注合并为一个 PDF。', 'Original pages and annotations in one PDF.')}</small>
            </div>
            <button
              type="button"
              className="outline"
              disabled={!canExport}
              onClick={() => savePDF('annotated')}
            >
              {t('下载 PDF', 'Download PDF')}
            </button>
          </div>
          <div className="export-option">
            <Layers3 size={22} />
            <div>
              <strong>{t('红色套印层', 'Ink overlay')}</strong>
              <small>{t('透明 PDF，用于在原卷上打印红笔。', 'A transparent PDF for printing marks onto the original pages.')}</small>
            </div>
            <button
              type="button"
              className="primary"
              disabled={!canExport}
              onClick={() => savePDF('red')}
            >
              {t('下载套印', 'Download overlay')}
            </button>
          </div>
          {photoSource && (
            <p className="modal-warn">{t('原纸尺寸未知，套印前请测量原纸。', 'Measure the original sheet before overprinting this photo.')}</p>
          )}
          {!photoSource && nonstandardPage && (
            <p className="modal-warn">
              {t(`第 ${nonstandardPage.sourceIndex + 1} 页的纸面规格特殊，套印前请核对边距。`, `Page ${nonstandardPage.sourceIndex + 1} has nonstandard page geometry. Check its margins before overprinting.`)}
            </p>
          )}
          {!!mixedIssues && (
            <p className="modal-warn">{t('本批纸型或方向不一，套印时请分组打印。', 'Group pages by paper size and orientation when overprinting.')}</p>
          )}
          {missingScoreSpot && <p>{t('部分分数尚未指定落分位置，导出的卷面将省略这些分数。', 'Scores without a position on the page will be omitted from the PDF.')}</p>}
          {!photoSource && p?.meta.printSafe && (
            <details className="calibration-note">
              <summary>{t('套印校准', 'Overprint calibration')}</summary>
              <p>{t('用同纸型废纸按 100% 实际大小试印，核对红笔位置。', 'Print the calibration sheet at 100% on scrap paper of the same size to check alignment.')}</p>
              <button className="outline compact" type="button" onClick={getCalibration}>
                {t('下载校准页', 'Download calibration sheet')}
              </button>
            </details>
          )}
        </Modal>
      )}

    </>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
