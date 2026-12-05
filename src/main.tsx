import { createRoot } from 'react-dom/client';
import { installPressFeedback } from './pressFeedback';
import { displaySystemMessage, getLocale, t, useLocale } from './i18n';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  FileText,
  Layers3,
  Minus,
  PenLine,
  Plus,
  RotateCw,
  ScanLine,
  Sparkles,
} from 'lucide-react';
import { DeskLibrary } from './DeskLibrary';
import { Notifications } from './Notifications';
import { SiteSettings } from './SiteSettings';
import { readProofLayout, writeProofLayout } from './proofLayout';
import { readReviewRounds, writeReviewRounds } from './reviewRounds';
import { MobileDeskNav } from './MobileDeskNav';
import { assetUrl, builtin, builtinDisplay } from './catalog';
import { useDesk } from './useDesk';
import { useAssistant } from './useAssistant';
import { ConnectionPanel, ReviewRequestPanel } from './ApiPanels';
import { TemplatePanel } from './TemplatePanel';
import { TemplateHistory } from './TemplateHistory';
import { ICONS, Modal, PageRail, Paper, Review, type PaperProof } from './Workspace';
import { CoordinatesPanel, IntakePanel, SuggestionPanel } from './Assistant';
import { planBatchAdoption, suggestionDraftKey, type SuggestionDrafts } from './batchAdoption';
import { RunHistory } from './RunHistory';
import { queueCaption, QueueAnnouncement, ReviewQueuePanel } from './ReviewQueuePanel';
import {
  approved,
  BASE_TOOLS,
  toolLabel,
  correctionBounds,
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

type Dialog =
  | 'site-settings'
  | 'connect'
  | 'setup'
  | 'intake'
  | 'assist'
  | 'review-pages'
  | 'coordinates'
  | 'export'
  | 'reference'
  | 'manage'
  | null;
const millimetres = (points: number) => (points * 25.4 / 72).toLocaleString(getLocale(), {maximumFractionDigits: 1});
function App() {
  useLocale();
  useEffect(installPressFeedback, []);
  const [proofLayout, setProofLayout] = useState(readProofLayout);
  const [reviewRounds, setReviewRounds] = useState(readReviewRounds);
  const desk = useDesk(),
    ai = useAssistant(desk, { proofLayout, reviewRounds });
  const { session, busy, pending, index, notify, commit } = desk,
    batch = session?.batch,
    doc = session?.doc,
    p = batch?.pages[index];
  const builtIn = session && builtin(session.key);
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
    setModal(open => open === 'site-settings' ? open : null);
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
  function addMark(m: Mark) {
    if (!p || p.marks.length >= 100) {
      notify(t('每页最多可添加 100 条纸面批注。', 'Each page can have up to 100 ink annotations.'), true);
      return;
    }
    if (change({ marks: [...p.marks, m] })) {
      setSelection(m.id);
      if (m.kind === 'note' || (m.kind === 'caret' && !m.label)) setScreen('review');
    }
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
      return { status: confirmedLabel, label: t('导出已确认批次', 'Export confirmed batch'), act: startExport };
    if (!batch.setup.confirmed)
      return {
        status: t('任务与模板待确认', 'Task and template need confirmation'),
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
        status: t(`已确认 ${n} / ${batch.pages.length} 页`, `Confirmed ${n} of ${batch.pages.length} ${batch.pages.length === 1 ? 'page' : 'pages'}`),
        label: t('前往待复核页', 'Go to next page for review'),
        act: nextReview,
      };
    if (
      p.aid.decision?.contextRevision === batch.setup.revision &&
      (!job || p.aid.decision.attemptId === job.basis.attemptId || job.status === 'stale')
    )
      return { status: t(`第 ${index + 1} 页待教师确认`, `Page ${index + 1} awaits teacher confirmation`), label: t('核对本页记录', 'Review this page'), act: openReviewForm };
    if (job?.status === 'ready' && job.result?.taskMatch && job.result.taskMatch !== 'match') {
      return {
        status: job.result.taskMatch === 'mismatch' ? t(`第 ${index + 1} 页与批次任务不匹配`, `Page ${index + 1} does not match the batch task`) : t(`第 ${index + 1} 页的题目待核对`, `Check the task on page ${index + 1}`),
        label: t('核对本页与批次任务', 'Check page against task'),
        act: () => setModal('assist'),
      };
    }
    if (job?.status === 'ready' || job?.status === 'failed')
      return {
        status: job.status === 'ready' ? t(`第 ${index + 1} 页建议已就绪`, `Suggestions ready for page ${index + 1}`) : t('本页批阅未完成', 'Grading is incomplete for this page'),
        label: job.status === 'ready' ? t('复核批阅建议', 'Review suggestions') : t('查看原因并重试', 'View details and retry'),
        act: () => setModal('assist'),
      };
    if (batch.kind === 'demo' && !ai.connected)
      return {
        status: t('已确认模板 · 合成预设可用', 'Template confirmed · sample suggestions available'),
        label: t('打开本页预设建议', 'Open sample suggestions'),
        act: () => {
          setModal('assist');
          void ai.run(true);
        },
      };
    return { status: t('任务与模板已确认', 'Task and template confirmed'), label: t('选择批阅页', 'Select pages to grade'), act: beginReview };
  }
  const step = nextStep();
  const queuePanel = ai.queue && <ReviewQueuePanel queue={ai.queue} parallelism={ai.parallelism}
    onParallelismChange={ai.setParallelism} onStop={ai.stop} onDismiss={ai.dismissQueue} />;
  const reviewRequest = ai.connected && batch && doc && (
    <ReviewRequestPanel
      key={ai.connectionVersion}
      model={ai.model}
      reasoningEffort={ai.config.current.reasoningEffort}
      serviceSpeed={ai.serviceSpeed}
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
        void ai.run(false, pages);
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
      <main
        className="app-main immersive-desk"
        aria-busy={!!busy}
        data-screen={batch || busy ? screen : 'library'}
      >
        <DeskLibrary
          current={session?.key ?? null}
          batches={desk.batches}
          busy={!!busy}
          onOpen={(key) => {
            desk.select(key);
            if (key === session?.key) setScreen('paper');
          }}
          onImport={() => file.current?.click()}
          onManage={() => setModal('manage')}
          saveStatus={desk.blocked ? 'conflict' : pending ? 'saving' : session ? 'saved' : null}
          toolsAvailable={!!batch}
          canEdit={interact}
          referenceLabel={
            session && builtin(session.key)
              ? batch?.kind === 'photo'
                ? '历史红批对照'
                : '预设结果与原卷'
              : undefined
          }
          onSettings={() => {
            setAfterConnect(null);
            setModal('site-settings');
          }}
          onReference={() => setModal('reference')}
          onSetup={() => settings()}
          onIntake={() => setModal('intake')}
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
                    <small>{t('扫描原稿', 'Original scan')}</small>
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
                  <button
                    type="button"
                    className="tool coordinate-tool"
                    onClick={() => setModal('coordinates')}
                    disabled={!interact || !pageReady}
                    title={t('按纸面坐标落笔', 'Place annotation by coordinates')}
                    aria-label={t('按纸面坐标落笔', 'Place annotation by coordinates')}
                  >
                    <Crosshair size={16} />
                  </button>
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
                  <span className="status-dot" /> {t(`原始页序 · 第 ${index + 1} 页`, `Original page order · page ${index + 1}`)}
                </span>
                <span>
                  {batch.kind === 'photo'
                    ? t('照片比例 · 未标定纸张尺寸', 'Photo proportions · paper size unknown')
                    : `${millimetres(displaySize(p).width)} × ${millimetres(displaySize(p).height)} mm`}{' '}
                  · {displayAngle(p)}°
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
                  <span role="status">{step.status}</span>
                  {step.act !== openReviewForm && (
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
                onRerun={beginReview}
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
      </main>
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
      <Notifications notice={desk.notice} busy={busy} modal={modal}
        dismiss={id => desk.setNotice(current => current?.id === id ? null : current)} />
      {modal === 'manage' && session && batch && (
        <Modal
          name={builtin(session.key) ? t('重置内置工作副本', 'Reset built-in working copy') : t('删除本机批次', 'Delete local batch')}
          onClose={() => setModal(null)}
        >
          <p>
            {t(`将清除「${builtIn ? displayName : batch.fileName}」在本浏览器的分数、批注和模型记录。`, `This clears the scores, annotations and model runs for “${builtIn ? displayName : batch.fileName}” in this browser.`)}
            {builtin(session.key) ? t('原稿与固定参考仍可打开。', 'The originals and sample results will remain available.') : t('本机原文件保留。', 'The original file on your device will be kept.')}{t('其他批次的进度保留。', ' Other batches keep their progress.')}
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
      {modal === 'reference' && batch && (
        <Modal
          name={batch.kind === 'photo' ? t('早期 AI 批注 · 历史对照', 'Earlier AI annotations') : t('合成演示 · 固定参考', 'Synthetic demo · sample results')}
          wide={batch.kind === 'photo'}
          onClose={() => setModal(null)}
        >
          {batch.kind === 'photo' ? (
            <>
              <p>{t('同一张脱敏原稿的早期红批。历史图片仅在此对照，不参与本次输入或教师记录。', 'Earlier feedback on this anonymized page. These images are for comparison only and are excluded from the AI input and teacher record.')}</p>
              <div className="photo-pair">
                {[
                  ['case-a-source.jpg', t('脱敏原稿', 'Anonymized original')],
                  ['case-a-sol.jpg', t('早期 AI 批注', 'Earlier AI annotations')],
                ].map(([src, label]) => (
                  <figure key={src}>
                    <figcaption>{label}</figcaption>
                    <img src={assetUrl(src)} alt={label} width={1536} height={2048} />
                  </figure>
                ))}
              </div>
            </>
          ) : (
            <>
              <p>
                {t('五页虚构作答和随卷预设结果，可免 Key 查看。', 'Explore five fictional responses and their sample results without an API key.')}
                {batch?.setup.scoringEnabled !== false && <>{t(`第 ${index + 1} 页预设分数 ${doc?.fixture?.[index]?.score} / 25。`, ` Sample score for page ${index + 1}: ${doc?.fixture?.[index]?.score} / 25.`)}</>}
              </p>
              <nav className="reference-links">
                {[
                  ['practice.pdf', t('原始扫描件', 'Original scans')],
                  ['graded-example.pdf', t('预设批阅件', 'Sample annotated PDF')],
                  ['red-example.pdf', t('预设红色套印层', 'Sample ink overlay')],
                ].filter(([f]) => batch?.setup.scoringEnabled !== false || f === 'practice.pdf').map(([f, label]) => (
                  <a key={f} href={assetUrl(f)} target="_blank" rel="noopener noreferrer">
                    {label} ↗
                  </a>
                ))}
              </nav>
            </>
          )}
        </Modal>
      )}
      {modal === 'site-settings' && (
        <SiteSettings
          config={ai.preferencesReady ? ai.config.current : undefined}
          queueActive={!!ai.queue?.active}
          parallelism={ai.parallelism}
          onParallelismChange={ai.setParallelism}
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
      {modal === 'intake' && batch && (
        <Modal name={t('验页与方向', 'Page checks and orientation')} wide onClose={() => setModal(null)}>
          {ai.queue?.active && queuePanel}
          <QueueAnnouncement queue={ai.queue?.active ? ai.queue : null} />
          <IntakePanel
            onlineQueueActive={!!ai.queue?.active}
            batch={batch}
            index={index}
            queue={ai.progress}
            onRun={() => void ai.run(false)}
            onRunOne={() => void ai.run(true)}
            onStop={ai.stop}
            onSelect={choose}
            onViewPage={(i) => {
              choose(i);
              setModal(null);
              setScreen('paper');
            }}
            onReview={() => setModal('assist')}
            onSetup={() => settings()}
          />
        </Modal>
      )}
      {(modal === 'assist' || modal === 'review-pages') && batch && doc && p && (
        <Modal name={t('AI 助手', 'AI assistant')} wide footerRef={modal === 'assist' ? setDecisionFooter : undefined} onClose={() => setModal(null)}>
          {modal === 'review-pages' ? reviewRequest : <>
            <QueueAnnouncement queue={ai.queue} />
            {queuePanel}
            {!ai.queue?.active && <button
              className={job?.status === 'ready' ? 'outline' : 'primary'}
              disabled={!!ai.progress || !interact}
              onClick={beginReview}
            >
              <Sparkles size={15} />
              {t('查看待发送整页', 'Preview pages to send')}
            </button>}
            <SuggestionPanel
              footer={decisionFooter}
              drafts={suggestionDrafts}
              hasOnlineQueue={!!ai.queue}
              doc={doc}
              batch={batch}
              p={p}
              job={job}
              queue={ai.progress}
              onRun={() => void ai.run(true)}
              onStop={ai.stop}
              onDecide={(status, options) => {
                const saved = commit((b) => decide(b, index, status, options));
                if (saved) notify(t('已登记教师决定。', 'Teacher decision saved.'));
                return saved;
              }}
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
              <p className="modal-warn action-hint" id="export-help"><span className="marker-text">{t(`还有 ${exportTodo.length} 页未确认。完成复核后才能导出。`, `${exportTodo.length} ${exportTodo.length === 1 ? "page still needs" : "pages still need"} confirmation. Finish reviewing before exporting.`)}</span></p>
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
              <small>{t('扫描内容和红笔标记合并，供留档和屏幕检查。', 'Combines each scan with its ink marks for viewing or archiving.')}</small>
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
              <small>{t('按每页显示尺寸导出透明 PDF，只保留纸面上的红笔。', 'A transparent PDF of the ink marks at each page’s displayed size.')}</small>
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
          {batch.kind === 'photo' && (
            <p className="modal-warn">{t('照片按原图比例导出，原纸尺寸未知。实体套印前建议对照原纸测量。', 'The photo retains its original proportions. Its physical size is unknown. Measure the original paper before overprinting.')}</p>
          )}
          {batch.kind !== 'photo' && nonstandardPage && (
            <p className="modal-warn">
              {t(`第 ${nonstandardPage.sourceIndex + 1} 页的裁切范围、原点或尺寸单位与标准纸面不同。红笔按可见区域导出，实体套印前建议核对边距和偏移。`, `Page ${nonstandardPage.sourceIndex + 1} uses a nonstandard crop, origin or unit. Its ink follows the visible area. Check margins and alignment before overprinting.`)}
            </p>
          )}
          {!!mixedIssues && (
            <p className="modal-warn">{t('本批纸型或方向不一，PDF 保留各页尺寸。实体套印时建议按纸型和进纸方向分组打印。', 'The pages have different sizes or orientations. The PDF preserves each page size. For overprinting, group pages by paper size and feed direction.')}</p>
          )}
          {missingScoreSpot && <p>{t('有些已评分的页尚未指定落分位置，这些页只导出已有的纸面批注。', 'Some scores have no position on the page. Only existing ink marks will appear on those pages.')}</p>}
          {batch.kind !== 'photo' && p?.meta.printSafe && (
            <div className="calibration-note">
              <strong>{t('首次套印建议', 'First-time overprinting')}</strong>
              <p>{t('打印时选「实际大小（100%）」。可用同纸型废纸试印校准页，检查缩放、偏移和进纸方向。', 'Print at actual size (100%). You can use scrap paper of the same size to check scale, alignment and feed direction.')}</p>
              <button className="outline compact" type="button" onClick={getCalibration}>
                {t('下载当前纸型校准页（不含原稿）', 'Download calibration sheet (no original scan)')}
              </button>
            </div>
          )}
        </Modal>
      )}

      {modal === 'coordinates' && p && (
        <Modal name={t('按纸面坐标落笔', 'Place annotation by coordinates')} onClose={() => setModal(null)}>
          <CoordinatesPanel
            kind={tool}
            scoringEnabled={batch?.setup.scoringEnabled !== false}
            onPlace={(entry) => {
              if (entry.kind === 'score') {
                change({ scoreSpot: correctionBounds('score', entry, entry) });
                setModal(null);
                setTool('select');
                return;
              }
              const bounds = correctionBounds(
                entry.kind,
                { x: entry.x, y: entry.y },
                { x: entry.x2, y: entry.y2 },
              );
              if (!bounds) {
                notify(t('起点和终点太近，请拉开纸面坐标。', 'The start and end points are too close. Move them farther apart.'), true);
                return;
              }
              addMark({
                id: crypto.randomUUID(),
                kind: entry.kind,
                ...bounds,
                label: entry.label,
                note: '',
                excerpt: '',
              });
              setModal(null);
              setTool('select');
            }}
          />
        </Modal>
      )}
    </>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
