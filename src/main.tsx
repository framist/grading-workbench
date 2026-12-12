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
import { PaperTooltip, PaperTooltipProvider } from './PaperTooltip';
import { StartPage } from './StartPage';
import { gradingInProgress, initialDesk, useSiteNavigation } from './siteNavigation';
import { assetUrl } from './sitePaths';
import { nextPending, pageWorkflow } from './pageWorkflow.ts';
import { DeskFrame } from './DeskFrame';
import { initializeDeskTheme } from './deskThemes';
import { DeskLibrary } from './DeskLibrary';
import { Notifications } from './Notifications';
import { CardLink, CreditCelebration } from './CreditImport';
import { SiteSettings } from './SiteSettings';
import { readCorrectionFontRange, saveCorrectionFontRange } from './correctionFont';
import { readProofLayout, writeProofLayout } from './proofLayout';
import { readReviewRounds, writeReviewRounds } from './reviewRounds';
import { MobileDeskNav } from './MobileDeskNav';
import { archivedSample, builtin, builtinDisplay } from './catalog';
import { useDesk } from './useDesk';
import { useAssistant } from './useAssistant';
import { ConnectionPanel, ReviewRequestPanel } from './ApiPanels';
import { TemplatePanel } from './TemplatePanel';
import { TemplateHistory } from './TemplateHistory';
import { Modal, PageRail, Paper, Review, type PaperProof } from './Workspace';
import { ToolIcon } from './ToolIcon';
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
import './start.css';
import './credits.css';

const PhotoImport = lazy(() => import('./PhotoImport').then(module => ({ default: module.PhotoImport })));
type Dialog =
  | 'import'
  | 'scan'
  | 'site-settings'
  | 'connect'
  | 'setup'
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
  const [initialView] = useState(initialDesk);
  const desk = useDesk(initialView),
    ai = useAssistant(desk, { proofLayout, reviewRounds, correctionFontRange });
  const { session, busy, pending, index, notify, commit } = desk,
    batch = session?.batch,
    doc = session?.doc,
    p = batch?.pages[index];
  const builtIn = session && builtin(session.key);
  const photoSource = batch?.kind === 'photo' || !!doc?.cameraScan;
  const archive = session && archivedSample(session.key);
  const displayName = builtIn ? builtinDisplay(builtIn).title : archive?.title ?? batch?.displayTitle ?? sourceTitle(batch?.fileName ?? '');
  const sourceName = builtIn || archive ? displayName : batch?.fileName ?? '';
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
  const [previewHost, setPreviewHost] = useState<HTMLDivElement | null>(null);
  const [reviewMode, setReviewMode] = useState<'auto' | 'suggestions' | 'edit'>('auto');
  const [expanded, setExpanded] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const navigate = useSiteNavigation(desk, { grading: !!ai.progress, dialogOpen: !!modal, confirming });
  const [decisionFooter, setDecisionFooter] = useState<HTMLDivElement | null>(null);
  const unavailable = desk.blocked ? t('作业未保存。请先记下本页修改，再刷新核对。', 'Changes could not be saved. Note your edits before refreshing.') : busy ? displaySystemMessage(busy) : busy;
  const interact = !unavailable && !confirming;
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
    setReviewMode('auto');
    setExpanded(false);
    setPaperProof(null);
    setSelection(null);
    setTool('select');
    setPaperToolsOpen(false);
    setZoom(1);
    setScreen('paper');
    setModal(open => open === 'site-settings' ? open : null);
  }, [doc, batch?.instance]);
  function choose(i: number) {
    if (i !== index && batch && i >= 0 && i < batch.pages.length) {
      if (confirming || busy) return;
      desk.choose(i);
      setReviewMode('auto');
      setExpanded(false);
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
    const next = nextPending(batch, index);
    if (next !== null) choose(next);
  }
  async function confirmPage(advance: boolean) {
    if (!p || !batch || !interact || !pageReady) return;
    setConfirming(true);
    const ok = await desk.confirm(p, !!ai.progress);
    setConfirming(false);
    const current = desk.live.current;
    if (!ok || !current || current.doc !== doc || current.batch.instance !== batch.instance ||
        !approved(current.batch.pages[index], current.batch)) return;
    const next = nextPending(current.batch, index);
    if (next === null) notify(t('所有页面都已确认，可以导出了。', 'All pages confirmed. Ready to export.'));
    else if (advance) {
      choose(next);
      if (pageWorkflow(current.batch, current.batch.pages[next], !!ai.progress).state === 'suggestions') setScreen('review');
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
    setReviewMode('edit');
    setPaperToolsOpen(false);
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
      throw new Error(t('作业已更新，请重新打开题目与批阅要求。', 'The assignment has changed. Reopen Task and grading instructions.'));
    const adopted = ai.templates.adopt(current.batch, v, max, requestId);
    if (commit(() => adopted)) {
      ai.stop();
      if (!afterSetup) showReview('auto');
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
  function showReview(mode: typeof reviewMode) {
    setReviewMode(mode);
    setScreen('review');
    setExpanded(false);
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.review-scroll')?.scrollTo({top:0}));
  }
  const workflow = batch && p ? pageWorkflow(batch, p, !!ai.progress) : null;
  const showSuggestions = !!batch?.setup.confirmed && (reviewMode === 'suggestions' ||
    reviewMode === 'auto' && workflow?.state === 'suggestions');
  const choosing = workflow?.state === 'start' || workflow?.state === 'problem' || workflow?.state === 'working';
  const sample = !!doc?.fixture;
  const realSample = sample && batch?.kind === 'photo';
  const setupLabel = batch?.kind === 'demo' ? t('查看样卷的批阅要求','Check the sample task')
    : builtIn ? t('查看批阅要求', 'Check instructions for both papers')
    : t('填写题目与批阅要求','Set grading instructions');
  const aiLabel = t('请 AI 先批', 'Grade with AI');
  function loadSample() {
    showReview('auto');
    setTool('select');
    void ai.run();
  }
  function manual() {
    if (commit(b => decide(b, index, 'manual', {reason:'教师选择人工批阅'}))) showReview('edit');
  }
  function phoneAction() {
    if (workflow?.state === 'setup') return settings();
    if (workflow?.state === 'approved') return canExport ? startExport() : nextReview();
    if (choosing && sample && !ai.progress) return loadSample();
    showReview('auto');
  }
  const phoneLabel = workflow?.state === 'setup' ? setupLabel
    : workflow?.state === 'approved' ? (canExport ? t('导出作业','Export assignment') : t('下一待批页', 'Next pending page'))
    : workflow?.state === 'suggestions' ? t('核对本页建议','Check suggestions')
    : workflow?.state === 'editing' ? t('核对并确认本页','Review this page')
    : ai.queue?.active ? queueCaption(ai.queue) : sample ? t('载入样例建议','Load sample suggestions')
    : t('选择批阅方式', 'Choose how to grade');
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
        setModal(null);
        setTool('select');
        showReview('auto');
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
    showReview('auto');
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
      if (!current || current.doc !== session.doc) throw new Error(t('作业已切换。', 'The active assignment has changed.'));
      const saved = (await getSource(current.key))?.batch,
        b = current.batch;
      if (saved?.revision !== b.revision || saved.instance !== b.instance)
        throw new Error(t('保存版本不一致，请刷新后再导出。', 'The saved version has changed. Refresh before exporting.'));
      const manifest = exportManifest(b, current.doc.id, current.doc.infos, mode);
      if (b.pages.some((page) => gateMessage(b, page))) throw new Error(t('请先完成每页的人工复核。', 'Complete the teacher review for every page before exporting.'));
      const suffix = mode === 'red' ? t('红色套印', 'ink-overlay') : t('带批注', 'annotated');
      download(await buildPDF(current.doc.pdf, manifest), `${sourceTitle(sourceName)}-${suffix}.pdf`);
      notify(t('PDF 已生成，可在下载列表查看。', 'PDF ready. See your downloads.'));
    });
  }
  return (
    <>
      {!session && !busy && <StartPage batches={desk.batches} resume={desk.resume} onOpen={desk.select} onNavigate={navigate}
        onPDF={() => file.current?.click()} onScan={() => setModal('scan')}
        onSettings={() => setModal('site-settings')} />}
      {session && <DeskFrame busy={!!busy} screen={screen} resizable>
        <DeskLibrary
          current={session.key}
          batches={desk.batches}
          busy={!!busy || confirming}
          onHome={() => {
            if (ai.progress) {
              notify(gradingInProgress());
              return;
            }
            desk.goHome();
          }}
          onOpen={(key) => {
            desk.select(key);
            if (key === session.key) setScreen('paper');
          }}
          onImport={() => setModal('import')}
          onManage={() => setModal('manage')}
          saveStatus={desk.blocked ? 'conflict' : pending ? 'saving' : 'saved'}
          toolsAvailable={!!batch}
          canEdit={interact}
          onSettings={() => {
            setAfterConnect(null);
            setModal('site-settings');
          }}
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
              queueActive={!!ai.progress}
            />
          )}
        </DeskLibrary>
        {batch && doc && p && (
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
                  <h2 title={sourceName}>{displayName}</h2>
                  <span className="sheet-size">
                    {realSample ? t('已校正扫描件', 'Corrected scan')
                      : photoSource ? t('照片原始比例', 'Original photo proportions')
                      : `${millimetres(displaySize(p).width)} × ${millimetres(displaySize(p).height)} mm`}
                    {displayAngle(p) !== 0 && ` · ${displayAngle(p)}°`}
                  </span>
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
                <div className="sheet-controls">
                  <button
                    type="button"
                    className="paper-tool-toggle outline"
                    aria-label={t('批注工具', 'Annotation tools')}
                    aria-controls="paper-tools"
                    aria-expanded={paperToolsOpen}
                    onClick={() => setPaperToolsOpen((open) => !open)}
                  >
                    {tool === 'select' ? <PenLine className="mark-icon" size={15} /> : <ToolIcon tool={tool} size={15} />}
                    {tool === 'select' ? t('批注', 'Annotate') : <span className="active-tool">{toolLabel(tool)}</span>}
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
                <PaperTooltipProvider delayDuration={300}>
                  <div className="ink-tools" role="group" aria-label={t('选取批注工具', 'Select an annotation tool')}>
                    {(Object.keys(BASE_TOOLS) as Tool[]).map(id => {
                      const label = toolLabel(id);
                      if (id === 'score' && batch.setup.scoringEnabled === false) return null;
                      return (
                        <PaperTooltip key={id} side="top" text={id === 'select' ? t('选择并拖动纸面批注', 'Select and drag annotations on the page') : label}>
                          <button
                            type="button"
                            data-tool={id}
                            className={tool === id ? 'tool active' : 'tool'}
                            aria-pressed={tool === id}
                            aria-label={label}
                            onClick={() => {
                              if (id === 'comment' && p.marks.some(m => m.kind === 'comment')) {
                                editPageComment();
                                return;
                              }
                              setReviewMode('edit');
                              setTool(id);
                              setPaperToolsOpen(false);
                              setSelection(null);
                            }}
                            disabled={!interact}
                          >
                            <ToolIcon tool={id} />
                            <span>{label}</span>
                          </button>
                        </PaperTooltip>
                      );
                    })}
                  </div>
                </PaperTooltipProvider>
              </div>
              <Paper
                previewHost={setPreviewHost}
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
                onError={(m) => {
                  // Disposing a page during navigation can cancel a render before React unmounts it.
                  if (desk.live.current?.doc === doc) notify(m, true);
                }}
                disabled={!interact || showSuggestions}
              />
              <button type="button" className="paper-next primary" aria-label={ai.queue?.active ? t("查看批阅进度", "View progress") : undefined} disabled={!interact} onClick={phoneAction}>
                <span>{phoneLabel}</span><ArrowRight size={16}/>
              </button>
            </section>
            <section id="desk-review" className="desk-review" data-suggestions={showSuggestions}
              data-expanded={expanded} aria-label={t('批阅本页', 'Grade this page')}>
              <header className="page-heading">
                <h2>{t(`第 ${index + 1} 页`, `Page ${index + 1}`)}</h2>
                <span className="status-pill" data-state={workflow?.state}>{workflow?.label}</span>
                {showSuggestions && <button className="tiny expand-sheet" aria-expanded={expanded}
                  onClick={() => setExpanded(!expanded)}>{expanded ? t('查看卷面', 'Show paper') : t('展开', 'Expand')}</button>}
              </header>
              <div className="review-scroll" key={p.id + (showSuggestions ? ':suggest' : ':edit')}>
                {queuePanel}
                {workflow?.state === 'setup' && <div className="workflow-next">
                  <h3>{t('先看看这次作业的要求', 'Start with the assignment')}</h3>
                  <p>{realSample ? t('确认要求后，可免费载入预先生成的 AI 建议，无需登录。','Confirm the task to load pre-generated AI suggestions for free, without signing in.')
                    : sample ? t('题目和评分标准已备好。确认后就可以免费试批。','The prompt and rubric are ready. Confirm them to try a free sample.')
                    : t('同一份作业共用一个题目。可以打分，也可以只写批注。','Use one prompt for these pages. Give scores or just add comments.')}</p>
                  <button className="primary next-step" disabled={!interact} onClick={() => settings()}>{setupLabel}<ArrowRight size={16}/></button>
                </div>}
                {!showSuggestions && batch.setup.confirmed && <div className={choosing ? 'workflow-next' : 'more-actions'}>
                  {workflow?.state === 'problem' && <p role="status" className="modal-warn">{displaySystemMessage(job?.error || t('批阅未完成，可以重新选页或自己批。','Grading did not finish. Choose pages again or grade by hand.'))}</p>}
                  {choosing && sample && !ai.progress && <button className="primary next-step" onClick={loadSample} disabled={!interact}>
                    <Sparkles size={16}/>{t('载入样例建议','Load sample suggestions')}</button>}
                  {!ai.progress && <button className={choosing && !sample ? 'primary next-step' : 'subtle'} disabled={!interact} onClick={beginReview}>
                    <Sparkles size={16}/>{aiLabel}</button>}
                  {choosing && <button className="outline" disabled={!interact} onClick={manual}><PenLine size={16}/>{t('我自己批','Grade by hand')}</button>}
                  {ai.progress && !ai.queue && <p role="status">{t('正在读取样例建议…','Loading example suggestions…')}</p>}
                  {workflow?.state === 'suggestions' && <button className="primary" onClick={() => showReview('suggestions')}>{t('核对建议','Check suggestions')}</button>}
                </div>}
                {showSuggestions ? <>
                  <SuggestionPanel
                    footer={decisionFooter}
                    previewHost={previewHost}
                    onLocate={() => setExpanded(false)}
                    drafts={suggestionDrafts}
                    hasOnlineQueue={!!ai.queue}
                    doc={doc}
                    batch={batch}
                    p={p}
                    job={job}
                    queue={ai.progress}
                    onRun={() => void ai.run()}
                    onStop={ai.stop}
                    onDecide={(status, options, selectedMark) => {
                      const saved = commit(b => decide(b, index, status, options));
                      if (saved) {
                        setSelection(selectedMark);
                        showReview('edit');
                        if (selectedMark) requestAnimationFrame(() => {
                          document.querySelector('.mark-active')?.scrollIntoView({block: 'nearest'});
                        });
                      }
                      return saved;
                    }}
                    onAdoptAll={() => { adoptAllSuggestions(); showReview('auto'); }}
                    onPrev={() => choose(index - 1)}
                    onNext={() => choose(index + 1)}
                  />

                  <button className="tiny" onClick={() => showReview('edit')}>{t('返回我的批阅', 'Back to my review')}</button>
                  <button className="tiny" disabled={!interact || !!ai.progress} onClick={beginReview}>{aiLabel}</button>
                </> : (
                  <Review
                    placements={pageReady && paperProof?.page === p && paperProof.doc === doc &&
                      paperProof.scoringEnabled === (batch.setup.scoringEnabled !== false) ? paperProof.placements : null}
                    key={session.key + (batch.instance ?? '') + p.id}
                    p={p}
                    batch={batch}
                    selected={selection}
                    onSelect={setSelection}
                    change={change}
                    onAssistant={() => showReview('suggestions')}
                    job={job}
                    queueActive={!!ai.progress}
                    ready={pageReady}
                    unavailable={unavailable}
                    onApprove={advance => void confirmPage(advance)}
                    onExport={startExport}
                    onReopen={() => change({ checked: false })}
                    next={nextReview}
                    interact={interact}
                  />
                )}
                <RunHistory batch={batch} index={index} active={!!ai.progress} />
              </div>
              <div className="decision-footer" ref={setDecisionFooter}/>
            </section>
            <MobileDeskNav
              screen={screen}
              onScreen={setScreen}
              page={index + 1}
              total={batch.pages.length}
            />
          </>
        )}
      </DeskFrame>}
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
      {modal === 'import' && <Modal name={t('导入作业', 'Import assignment')} onClose={() => setModal(null)}>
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
      <CardLink config={ai.preferencesReady ? ai.config.current : undefined}
        credit={ai.credit} blocked={!!modal || !!ai.progress || confirming}
        configure={ai.configure} notify={notify} />
      {modal === 'manage' && session && batch && (
        <Modal
          name={builtIn ? t('重置样卷', 'Reset sample') : t('删除本机作业', 'Delete local assignment')}
          onClose={() => setModal(null)}
        >
          <p>
            {t(`将清除「${sourceName}」在本浏览器的分数、批注和模型记录。`, `This clears the scores, annotations and model runs for “${sourceName}” in this browser.`)}
            {builtIn ? t('重新打开时将从内置原稿开始。', 'Reopening the assignment starts from the built-in original.')
              : archive ? t('旧版原卷也将从本机删除，无法恢复。', 'The previous original will also be permanently removed from this browser.')
              : t('本机原文件保留。', 'The original file on your device will be kept.')}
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
              {builtIn ? t('确认重置样卷', 'Reset sample') : t('确认删除作业', 'Delete assignment')}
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
          name={t('设置 AI 连接', 'Set up AI access')}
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
        <Modal name={t('题目与批阅要求', 'Task and grading instructions')} wide onClose={() => setModal(null)}>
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
              if (ai.progress) throw new Error(t('AI 正在批阅。请等待完成，或在「批阅进度」中点「停止批阅」。', 'AI grading is in progress. Wait for it to finish or select Stop grading in Grading progress.'));
              return ai.templates.generate(source, i, signal);
            }}
            onConfirm={confirmSetup}
            onClose={() => setModal(null)}
          />
          <TemplateHistory batch={batch} />
        </Modal>
      )}
      {modal === 'review-pages' && batch && doc && p && (
        <Modal name={t('选择要批阅的页', 'Choose pages to grade')} wide onClose={() => setModal(null)}>
          {reviewRequest || <button className="primary" onClick={beginReview}>{t('设置 AI 连接', 'Set up AI access')}</button>}
        </Modal>
      )}
      {modal === 'export' && batch && (
        <Modal name={t('导出作业', 'Export assignment')} onClose={() => setModal(null)}>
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
            <p id="export-help" className="action-hint" role="status"><span className="marker-text">{unavailable || t('正在保存批阅记录，保存完成后即可下载。', 'Saving reviews. Downloads will be ready when the save finishes.')}</span></p>}
          <div className="export-option">
            <FileText size={22} />
            <div>
              <strong>{t('保存带批注的试卷', 'Save marked pages')}</strong>
              <small>{t('原卷和批注合并为一个 PDF。', 'Original pages and annotations in one PDF.')}</small>
            </div>
            <button
              type="button"
              className="primary"
              disabled={!canExport}
              onClick={() => savePDF('annotated')}
            >
              {t('下载 PDF', 'Download PDF')}
            </button>
          </div>
          <div className="export-option">
            <Layers3 size={22} />
            <div>
              <strong>{t('把红笔印回原卷', 'Print ink on the original')}</strong>
              <small>{t('透明 PDF，用于在原卷上打印红笔。', 'A transparent PDF for printing marks onto the original pages.')}</small>
            </div>
            <button
              type="button"
              className="outline"
              disabled={!canExport}
              onClick={() => savePDF('red')}
            >
              {t('仅导出红笔', 'Download ink only')}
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
            <p className="modal-warn">{t('各页的纸张尺寸或方向不同，套印时请分组打印。', 'Group pages by paper size and orientation when overprinting.')}</p>
          )}
          {missingScoreSpot && <p>{t('有些分数尚未标在卷面上，导出时不会显示。要显示分数，请用「标分」在相应页面点选位置。', 'Some scores have no position and will be left out of the PDF. Use Place score on each page to include them.')}</p>}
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

      {ai.imported && <CreditCelebration balance={ai.imported} onFinish={ai.setImported} />}
    </>
  );
}
// A relative icon URL would follow the document into each welcome section.
const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
if (icon) icon.href = assetUrl('favicon.svg');
initializeDeskTheme();
createRoot(document.getElementById('root')!).render(<App />);
