import { createRoot } from 'react-dom/client';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  FileText,
  Layers3,
  LoaderCircle,
  Minus,
  PenLine,
  Plus,
  RotateCw,
  ScanLine,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { DeskLibrary } from './DeskLibrary';
import { MobileDeskNav } from './MobileDeskNav';
import { assetUrl, builtin } from './catalog';
import { useDesk } from './useDesk';
import { useAssistant } from './useAssistant';
import { ConnectionPanel, ReviewRequestPanel } from './ApiPanels';
import { TemplatePanel } from './TemplatePanel';
import { TemplateHistory } from './TemplateHistory';
import { ICONS, Modal, PageRail, Paper, Review } from './Workspace';
import { CoordinatesPanel, IntakePanel, SuggestionPanel, type SuggestionDrafts } from './Assistant';
import { RunHistory } from './RunHistory';
import { queueCaption, QueueAnnouncement, ReviewQueuePanel } from './ReviewQueuePanel';
import {
  approved,
  BASE_TOOLS,
  changePage,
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
const rounded = (n: number) => Math.round(n * 10) / 10;
function App() {
  const desk = useDesk(),
    ai = useAssistant(desk);
  const { session, busy, pending, index, notify, commit } = desk,
    batch = session?.batch,
    doc = session?.doc,
    p = batch?.pages[index];
  const [modal, setModal] = useState<Dialog>(null),
    [afterSetup, setAfterSetup] = useState(false),
    [afterConnect, setAfterConnect] = useState<'grade' | 'template' | null>(null);
  const [screen, setScreen] = useState('paper'),
    [tool, setTool] = useState<Tool>('select'),
    [zoom, setZoom] = useState(1);
  const [paperToolsOpen, setPaperToolsOpen] = useState(false);
  const [selection, setSelection] = useState<string | null>(null),
    [pageReady, setPageReady] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const [suggestionDrafts] = useState<SuggestionDrafts>(() => new Map());
  const unavailable = desk.blocked ? '本机保存有冲突，请刷新后重新打开批次。' : busy;
  const interact = !unavailable;
  const job = batch ? jobDisplay(batch, index) : null,
    n = batch?.pages.filter((v) => approved(v, batch)).length ?? 0;
  const canExport = !!batch && n === batch.pages.length && !pending && interact;
  const exportTodo = modal === 'export' && batch
    ? batch.pages.filter(page => !approved(page, batch) || !!gateMessage(batch, page)) : [];
  const nonstandardPage = batch?.pages.find((v) => !v.meta.printSafe);
  const missingScoreSpot = batch?.setup.scoringEnabled !== false && batch?.pages.some((v) => v.score !== null && !v.scoreSpot);
  const mixedIssues = batch ? batchReviewSummary(batch).mixed.length : 0;
  useEffect(() => {
    setPageReady(false);
    setSelection(null);
    setTool('select');
    setPaperToolsOpen(false);
    setZoom(1);
    setScreen('paper');
    setModal(null);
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
  }, [index, batch, busy, modal]);
  function change(patch: Partial<Page>) {
    commit((b) => markedChange(b, index, patch));
  }
  function addMark(m: Mark) {
    if (!p || p.marks.length >= 100) {
      notify('每页最多可添加 100 条纸面批注。', true);
      return;
    }
    if (commit((b) => changePage(b, index, { marks: [...b.pages[index].marks, m] }))) {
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
      throw new Error('批次已更新，请重新打开任务与模板。');
    const adopted = ai.templates.adopt(current.batch, v, max, requestId);
    if (commit(() => adopted)) {
      ai.stop();
      if (v.scoringEnabled === false && tool === 'score') setTool('select');
      if (afterSetup && !ai.connected) {
        setAfterConnect('grade');
        setModal('connect');
      } else setModal(afterSetup ? 'review-pages' : null);
    } else throw new Error('本机保存未完成，请关闭面板查看保存状态。');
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
      return { status: `${n} 页均已确认`, label: '导出已确认批次', act: startExport };
    if (!batch.setup.confirmed)
      return {
        status: '任务与模板待确认',
        label: batch.kind === 'upload' ? '设置任务与模板' : '查看固定任务草案',
        act: () => settings(),
      };
    if (ai.progress)
      return {
        status: `已处理 ${ai.progress.done} / ${ai.progress.total} 页`,
        label: '查看批阅进度',
        act: () => setModal('assist'),
      };
    if (approved(p, batch))
      return {
        status: `已确认 ${n} / ${batch.pages.length} 页`,
        label: '前往待复核页',
        act: nextReview,
      };
    if (
      p.aid.decision?.contextRevision === batch.setup.revision &&
      (!job || p.aid.decision.attemptId === job.basis.attemptId || job.status === 'stale')
    )
      return { status: `第 ${index + 1} 页待教师确认`, label: '核对本页记录', act: openReviewForm };
    if (job?.status === 'ready' && job.result?.taskMatch && job.result.taskMatch !== 'match') {
      return {
        status: job.result.taskMatch === 'mismatch' ? `第 ${index + 1} 页与批次任务不匹配` : `第 ${index + 1} 页的题目待核对`,
        label: '核对本页与批次任务',
        act: () => setModal('assist'),
      };
    }
    if (job?.status === 'ready' || job?.status === 'failed')
      return {
        status: job.status === 'ready' ? `第 ${index + 1} 页建议已就绪` : '本页批阅未完成',
        label: job.status === 'ready' ? '复核批阅建议' : '查看原因并重试',
        act: () => setModal('assist'),
      };
    if (batch.kind === 'demo' && !ai.connected)
      return {
        status: '已确认模板 · 合成预设可用',
        label: '打开本页预设建议',
        act: () => {
          setModal('assist');
          void ai.run(true);
        },
      };
    return { status: '任务与模板已确认', label: '选择批阅页', act: beginReview };
  }
  const step = nextStep();
  const queuePanel = ai.queue && <ReviewQueuePanel queue={ai.queue} parallelism={ai.parallelism}
    onParallelismChange={ai.setParallelism} onStop={ai.stop} onDismiss={ai.dismissQueue} />;
  const reviewRequest = ai.connected && batch && doc && (
    <ReviewRequestPanel
      key={ai.connectionVersion}
      model={ai.model}
      reasoningEffort={ai.config.current.reasoningEffort}
      parallelism={ai.parallelism}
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
      if (Math.min(width, height) < 170) throw new Error('纸面过小，无法生成可靠的校准页。');
      download(await calibrationPDF(width, height), '套印校准页-仅用废纸.pdf');
    } catch (e) {
      notify(messageOf(e), true);
    }
  }
  function savePDF(mode: Mode) {
    if (!session || !interact) return;
    setModal(null);
    void desk.operation('正在生成 PDF…', async () => {
      const current = desk.live.current;
      if (!current || current.doc !== session.doc) throw new Error('批次已切换。');
      const saved = (await getSource(current.key))?.batch,
        b = current.batch;
      if (saved?.revision !== b.revision || saved.instance !== b.instance)
        throw new Error('保存版本不一致，请刷新后再导出。');
      const manifest = exportManifest(b, current.doc.id, current.doc.infos, mode);
      if (b.pages.some((page) => gateMessage(b, page))) throw new Error('请先完成每页的人工复核。');
      download(
        await buildPDF(current.doc.pdf, manifest),
        sourceTitle(b.fileName) + '-' + (mode === 'red' ? '红色套印' : '带批注') + '.pdf',
      );
      notify('PDF 已生成，可在下载列表查看。');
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
          saveStatus={desk.blocked ? '保存冲突' : pending ? '正在保存' : '本机工作台'}
          connected={ai.connected}
          toolsAvailable={!!batch}
          canEdit={interact}
          referenceLabel={
            session && builtin(session.key)
              ? batch?.kind === 'photo'
                ? '历史红批对照'
                : '预设结果与原卷'
              : undefined
          }
          onConnect={() => {
            setAfterConnect(null);
            setModal('connect');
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
              aria-label="纸面工作区"
            >
              <header className="stage-head batch-heading">
                <div className="stage-title">
                  <ScanLine size={18} />
                  <div>
                    <h2 title={batch.fileName}>
                      {builtin(session.key)?.title ?? batch.displayTitle ?? sourceTitle(batch.fileName)}
                    </h2>
                    <small>扫描原稿</small>
                  </div>
                </div>
                <div className="sheet-controls">
                  <button
                    type="button"
                    className="paper-tool-toggle outline"
                    aria-label="批注工具"
                    aria-controls="paper-tools"
                    aria-expanded={paperToolsOpen}
                    onClick={() => setPaperToolsOpen((open) => !open)}
                  >
                    <PenLine size={15} />
                    批注
                  </button>
                  <button
                    className="icon-button"
                    type="button"
                    aria-label="上一页"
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
                    aria-label="下一页"
                    disabled={index === batch.pages.length - 1 || !!busy}
                    onClick={() => choose(index + 1)}
                  >
                    <ChevronRight size={18} />
                  </button>
                </div>
              </header>
              <div id="paper-tools" className="toolbar" role="group" aria-label="批注工具">
                <div className="tools-left">
                  <div className="ink-tools" role="group" aria-label="选取批注工具">
                    {Object.entries(BASE_TOOLS).map(([id, label]) => {
                      if (id === 'score' && batch.setup.scoringEnabled === false) return null;
                      const Icon = ICONS[id as Tool];
                      return (
                        <button
                          type="button"
                          key={id}
                          className={tool === id ? 'tool active' : 'tool'}
                          aria-pressed={tool === id}
                          aria-label={label}
                          title={label}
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
                    title="按纸面坐标落笔"
                    aria-label="按纸面坐标落笔"
                  >
                    <Crosshair size={16} />
                  </button>
                </div>
                <div className="tools-right">
                  <button
                    type="button"
                    aria-label="顺时针旋转 90 度"
                    title="顺时针旋转 90°"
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
                    aria-label="缩小"
                    className="icon-button"
                    onClick={() => setZoom((z) => Math.max(0.75, z - 0.25))}
                    disabled={zoom <= 0.75}
                  >
                    <Minus size={15} />
                  </button>
                  <span className="zoom">{Math.round(zoom * 100)}%</span>
                  <button
                    type="button"
                    aria-label="放大"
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
                onScore={(position) => {
                  change({ scoreSpot: position });
                  setTool('select');
                }}
                onReady={setPageReady}
                onError={(m) => notify(m, true)}
                disabled={!interact}
              />
              <div className="stage-foot">
                <span>
                  <span className="status-dot" /> 原始页序 · 第 {index + 1} 页
                </span>
                <span>
                  {batch.kind === 'photo'
                    ? '照片比例 · 未标定纸张尺寸'
                    : `${rounded((displaySize(p).width * 25.4) / 72)} × ${rounded((displaySize(p).height * 25.4) / 72)} mm`}{' '}
                  · {displayAngle(p)}°
                </span>
              </div>
              {step && (
                <button
                  type="button"
                  className="paper-next primary"
                  disabled={!interact}
                  aria-label={ai.queue?.active ? '查看批阅进度' : undefined}
                  onClick={ai.queue?.active ? () => setModal('assist') : step.act}
                >
                  <Sparkles size={16} />
                  <span className="action-label">{ai.queue?.active ? queueCaption(ai.queue) : step.label}</span>
                  <ArrowRight size={15} />
                </button>
              )}
            </section>
            <section id="desk-review" className="desk-review" aria-label="AI 助手与教师复核">
              {!modal && queuePanel}
              {step && !ai.queue?.active && (
                <div className="workflow-next">
                  <div className="desk-assistant-heading assistant-heading">
                    <Sparkles size={20} aria-hidden="true" />
                    <h2>AI 助手</h2>
                  </div>
                  <span role="status">{step.status}</span>
                  {step.act !== openReviewForm && (
                    <button
                      type="button"
                      className="primary next-step"
                      disabled={!interact}
                      onClick={step.act}
                    >
                      <span className="action-label">{step.label}</span>
                      <ArrowRight size={16} />
                    </button>
                  )}
                </div>
              )}
              <Review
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
        aria-label="选择批改 PDF"
        ref={file}
        onChange={(e) => {
          const chosen = e.target.files?.[0];
          e.target.value = '';
          if (chosen) desk.upload(chosen);
        }}
      />
      {!modal && <QueueAnnouncement queue={ai.queue} />}
      {busy && (
        <div className="toast desk-busy" role="status">
          <LoaderCircle size={15} className="spin" />
          {busy}
        </div>
      )}
      {desk.notice && (
        <div
          className={'toast' + (desk.notice.error ? ' error' : '')}
          role={desk.notice.error ? 'alert' : 'status'}
        >
          <ShieldCheck size={17} />
          <span>{desk.notice.text}</span>
          <button className="icon-button" aria-label="关闭提示" onClick={() => desk.setNotice(null)}>
            <X size={15} />
          </button>
        </div>
      )}
      {modal === 'manage' && session && batch && (
        <Modal
          name={builtin(session.key) ? '重置内置工作副本' : '删除本机批次'}
          onClose={() => setModal(null)}
        >
          <p>
            将清除「{builtin(session.key)?.title ?? batch.fileName}」在本浏览器的分数、批注和模型记录。
            {builtin(session.key) ? '原稿与固定参考仍可打开。' : '本机原文件保留。'}其他批次的进度保留。
          </p>
          <footer className="assist-actions">
            <button autoFocus className="outline" onClick={() => setModal(null)}>
              取消
            </button>
            <button
              className="primary danger"
              onClick={() => {
                setModal(null);
                desk.remove(session.key);
              }}
            >
              {builtin(session.key) ? '确认重置工作副本' : '确认删除批次'}
            </button>
          </footer>
        </Modal>
      )}
      {modal === 'reference' && batch && (
        <Modal
          name={batch.kind === 'photo' ? '早期 AI 批注 · 历史对照' : '合成演示 · 固定参考'}
          wide={batch.kind === 'photo'}
          onClose={() => setModal(null)}
        >
          {batch.kind === 'photo' ? (
            <>
              <p>同一张脱敏原稿的早期红批。历史图片仅在此对照，不参与本次输入或教师记录。</p>
              <div className="photo-pair">
                {[
                  ['case-a-source.jpg', '脱敏原稿'],
                  ['case-a-sol.jpg', '早期 AI 批注'],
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
                五页虚构作答和随卷预设结果，可免 Key 查看。
                {batch?.setup.scoringEnabled !== false && <>第 {index + 1} 页预设分数 {doc?.fixture?.[index]?.score} / 25。</>}
              </p>
              <nav className="reference-links">
                {[
                  ['practice.pdf', '原始扫描件'],
                  ['graded-example.pdf', '预设批阅件'],
                  ['red-example.pdf', '预设红色套印层'],
                ].filter(([f]) => batch?.setup.scoringEnabled !== false || f === 'practice.pdf').map(([f, t]) => (
                  <a key={f} href={assetUrl(f)} target="_blank" rel="noopener noreferrer">
                    {t} ↗
                  </a>
                ))}
              </nav>
            </>
          )}
        </Modal>
      )}
      {modal === 'connect' && (
        <Modal
          name="配置 AI 助手"
          onClose={() => setModal(afterConnect === 'template' ? 'setup' : null)}
        >
          <ConnectionPanel
            config={ai.config.current}
            onSave={(c) => {
              ai.configure(c);
              setModal(
                afterConnect === 'template'
                  ? 'setup'
                  : afterConnect === 'grade' && batch
                    ? 'review-pages'
                    : null,
              );
            }}
            onClear={() => {
              ai.configure({ ...ai.config.current, key: '' });
              setModal(afterConnect === 'template' ? 'setup' : null);
            }}
          />
        </Modal>
      )}
      {(modal === 'setup' || (modal === 'connect' && afterConnect === 'template')) && batch && doc && (
        <Modal name="任务与模板" wide onClose={() => setModal(null)}>
          <TemplatePanel
            key={batch.instance ?? doc.id}
            batch={batch}
            doc={doc}
            index={index}
            model={ai.model}
            reasoningEffort={ai.config.current.reasoningEffort}
            connectionVersion={ai.connectionVersion}
            connected={ai.connected}
            onConnect={() => {
              setAfterConnect('template');
              setModal('connect');
            }}
            onChangeMasks={changeMasks}
            onGenerate={(source, i, signal) => {
              if (ai.progress) throw new Error('当前批阅仍在进行，请等候完成或在 AI 助手中停止本轮。');
              return ai.templates.generate(source, i, signal);
            }}
            onConfirm={confirmSetup}
            onClose={() => setModal(null)}
          />
          <TemplateHistory batch={batch} />
        </Modal>
      )}
      {modal === 'intake' && batch && (
        <Modal name="验页与方向" wide onClose={() => setModal(null)}>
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
        <Modal name="AI 助手" wide onClose={() => setModal(null)}>
          {modal === 'review-pages' ? reviewRequest : <>
            <QueueAnnouncement queue={ai.queue} />
            {queuePanel}
            {!ai.queue?.active && <button
              className={job?.status === 'ready' ? 'outline' : 'primary'}
              disabled={!!ai.progress || !interact}
              onClick={beginReview}
            >
              <Sparkles size={15} />
              查看待发送整页
            </button>}
            <SuggestionPanel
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
                if (saved) notify('已登记教师决定。');
                return saved;
              }}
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
        <Modal name="导出批次" onClose={() => setModal(null)}>
          {exportTodo.length > 0 ? (
            <div>
              <p className="modal-warn action-hint" id="export-help">还有 {exportTodo.length} 页未确认。完成复核后才能导出。</p>
              <button className="outline compact" type="button" onClick={() => reviewForExport(exportTodo[0])}>
                去复核第 {exportTodo[0].sourceIndex + 1} 页
              </button>
            </div>
          ) : (
            <p className="modal-good">
              <Check size={16} /> {n} 页均已确认
            </p>
          )}
          {exportTodo.length === 0 && (unavailable || pending > 0) &&
            <p id="export-help" className="action-hint" role="status">{unavailable || '正在保存本批复核记录，保存完成后可下载。'}</p>}
          <div className="export-option">
            <FileText size={22} />
            <div>
              <strong>带批注的扫描件</strong>
              <small>扫描内容和红笔标记合并，供留档和屏幕检查。</small>
            </div>
            <button
              type="button"
              className="outline"
              disabled={!canExport}
              onClick={() => savePDF('annotated')}
            >
              下载 PDF
            </button>
          </div>
          <div className="export-option">
            <Layers3 size={22} />
            <div>
              <strong>红色套印层</strong>
              <small>按每页显示尺寸导出透明 PDF，只保留纸面上的红笔。</small>
            </div>
            <button
              type="button"
              className="primary"
              disabled={!canExport}
              onClick={() => savePDF('red')}
            >
              下载套印
            </button>
          </div>
          {batch.kind === 'photo' && (
            <p className="modal-warn">照片按原图比例导出，原纸尺寸未知。实体套印前建议对照原纸测量。</p>
          )}
          {batch.kind !== 'photo' && nonstandardPage && (
            <p className="modal-warn">
              第 {nonstandardPage.sourceIndex + 1} 页的裁切范围、原点或尺寸单位与标准纸面不同。红笔按可见区域导出，实体套印前建议核对边距和偏移。
            </p>
          )}
          {!!mixedIssues && (
            <p className="modal-warn">本批纸型或方向不一，PDF 保留各页尺寸。实体套印时建议按纸型和进纸方向分组打印。</p>
          )}
          {missingScoreSpot && <p>有些已评分的页尚未指定落分位置，这些页只导出已有的纸面批注。</p>}
          {batch.kind !== 'photo' && p?.meta.printSafe && (
            <div className="calibration-note">
              <strong>首次套印建议</strong>
              <p>打印时选「实际大小（100%）」。可用同纸型废纸试印校准页，检查缩放、偏移和进纸方向。</p>
              <button className="outline compact" type="button" onClick={getCalibration}>
                下载当前纸型校准页（不含原稿）
              </button>
            </div>
          )}
        </Modal>
      )}

      {modal === 'coordinates' && p && (
        <Modal name="按纸面坐标落笔" onClose={() => setModal(null)}>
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
                notify('起点和终点太近，请拉开纸面坐标。', true);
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
