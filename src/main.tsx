import { createRoot } from 'react-dom/client';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowRight,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  FileText,
  Layers3,
  LoaderCircle,
  Minus,
  Plus,
  RotateCw,
  ScanLine,
  Settings2,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { Directory } from './registry';
import { assetUrl, builtin } from './catalog';
import { useDesk } from './useDesk';
import { useAssistant, scanPage } from './useAssistant';
import { ConnectionPanel, ConsentPanel } from './ApiPanels';
import { draftRubric } from './responses.ts';
import { BoardLogo, ICONS, Modal, PageRail, Paper, Review } from './Workspace';
import { CoordinatesPanel, IntakePanel, SetupPanel, SuggestionPanel } from './Assistant';
import { RunHistory } from './RunHistory';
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
} from './model.ts';
import {
  batchReviewSummary,
  decide,
  gateMessage,
  jobDisplay,
  markedChange,
  reviseSetup,
} from './assistance.ts';
import { buildPDF, calibrationPDF, download } from './pdf.ts';
import { getSource } from './store';
import type { Mark } from './provider-contract';
import { messageOf, type Page, type Tool, type Mode, type SetupInput } from './types';
import './style.css';
import './assist.css';
import './desk.css';

type Dialog =
  | 'connect'
  | 'setup'
  | 'intake'
  | 'assist'
  | 'consent'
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
    [afterConnect, setAfterConnect] = useState(false);
  const [screen, setScreen] = useState('paper'),
    [tool, setTool] = useState<Tool>('select'),
    [zoom, setZoom] = useState(1);
  const [selection, setSelection] = useState<string | null>(null),
    [pageReady, setPageReady] = useState(false),
    [showRegion, setShowRegion] = useState(false);
  const [physical, setPhysical] = useState(false),
    [testPrint, setTestPrint] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const interact = !busy && !desk.blocked;
  const job = batch ? jobDisplay(batch, index) : null,
    n = batch?.pages.filter((v) => approved(v, batch.maxScore)).length ?? 0;
  const redIssue = batch?.pages.find((v) => !v.meta.printSafe || !v.scoreSpot),
    mixedIssues = batch ? batchReviewSummary(batch).mixed.length : 0;
  useEffect(() => {
    setPageReady(false);
    setSelection(null);
    setTool('select');
    setZoom(1);
    setScreen('paper');
    setModal(null);
    setShowRegion(false);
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
      if (!approved(batch.pages[i], batch.maxScore)) {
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
      if (m.kind === 'note') setScreen('review');
    }
  }
  function settings(thenReview = false) {
    setAfterSetup(thenReview);
    setModal('setup');
  }
  function confirmSetup(v: SetupInput, max: number) {
    ai.stop();
    if (commit((b) => reviseSetup(b, v, max))) {
      setShowRegion(true);
      setModal(afterSetup ? 'consent' : null);
    }
  }
  function beginReview() {
    if (!ai.connected) {
      setAfterConnect(true);
      setModal('connect');
    } else if (!batch?.setup.confirmed) settings(true);
    else setModal('consent');
  }
  function startExport() {
    setPhysical(false);
    setTestPrint(false);
    setModal('export');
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
    if (!session || !interact || (mode === 'red' && (!physical || !testPrint))) return;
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
      if (mode === 'red' && (b.kind === 'photo' || batchReviewSummary(b).mixed.length))
        throw new Error('本批纸张尺寸不适合套印。');
      download(
        await buildPDF(current.doc.pdf, manifest),
        sourceTitle(b.fileName) + '-' + (mode === 'red' ? '红色套印' : '带批注') + '.pdf',
      );
      notify('PDF 已生成，可在下载列表查看。');
    });
  }
  return (
    <>
      <header className="topbar">
        <div className="top-inner">
          <BoardLogo />
          <div className="top-actions">
            <span className="local-indicator">
              <span />
              {desk.blocked ? '保存冲突' : pending ? '正在保存' : '本机工作台'}
            </span>
            <button
              className="outline"
              onClick={() => {
                setAfterConnect(false);
                setModal('connect');
              }}
            >
              <Settings2 size={16} />
              {ai.connected ? '配置 AI 助手' : '连接 API'}
            </button>
          </div>
        </div>
      </header>
      <main className="app-main">
        <Directory
          current={session?.key ?? null}
          batches={desk.batches}
          busy={!!busy}
          onOpen={desk.select}
          onImport={() => file.current?.click()}
          onManage={() => setModal('manage')}
        />
        <input
          className="visually-hidden"
          type="file"
          accept="application/pdf,.pdf"
          aria-label="选择批改 PDF"
          ref={file}
          onChange={(e) => {
            const chosen = e.target.files?.[0];
            e.target.value = '';
            if (chosen) desk.upload(chosen);
          }}
        />
        {busy && (
          <div className="busybar" role="status">
            <LoaderCircle size={15} className="spin" />
            {busy}
          </div>
        )}
        {session && batch && doc && p && (
          <>
            <header className="batch-heading">
              <div>
                <p>当前批次</p>
                <h2>{builtin(session.key)?.title ?? sourceTitle(batch.fileName)}</h2>
              </div>
              <nav aria-label="批次操作">
                {builtin(session.key) && (
                  <button className="outline" onClick={() => setModal('reference')}>
                    <BookOpen size={15} />
                    {batch.kind === 'photo' ? '历史红批对照' : '预设结果与原卷'}
                  </button>
                )}
                <button className="outline" disabled={!interact} onClick={() => settings()}>
                  <Settings2 size={15} />
                  任务与模板
                </button>
                <button className="outline" disabled={!interact} onClick={() => setModal('intake')}>
                  <ScanLine size={15} />
                  验页与方向
                </button>
                <button
                  className="outline mobile-assistant"
                  disabled={!interact || !!ai.progress}
                  onClick={beginReview}
                >
                  用我的 Key 重新批阅
                </button>
                <button className="primary" disabled={!interact} onClick={startExport}>
                  <ArrowDownToLine size={15} />
                  导出批次
                </button>
              </nav>
            </header>
            <div className="mobile-tabs" aria-label="工作区视图">
              <button
                type="button"
                className={screen === 'queue' ? 'active' : ''}
                onClick={() => setScreen('queue')}
              >
                页序 {n}/{batch.pages.length}
              </button>
              <button
                type="button"
                className={screen === 'paper' ? 'active' : ''}
                onClick={() => setScreen('paper')}
              >
                扫描页
              </button>
              <button
                type="button"
                className={screen === 'review' ? 'active' : ''}
                onClick={() => setScreen('review')}
              >
                复核表单
              </button>
            </div>
            <div className="workspace">
              <PageRail
                doc={doc}
                batch={batch}
                index={index}
                onSelect={choose}
                onNext={nextReview}
                panelHidden={screen !== 'queue'}
              />
              <section
                className={'stage panel' + (screen !== 'paper' ? ' mobile-hide' : '')}
                aria-label="纸面工作区"
              >
                <header className="stage-head">
                  <div className="stage-title">
                    <ScanLine size={21} />
                    <div>
                      <h2>扫描原稿</h2>
                      <small title={batch.fileName}>{sourceTitle(batch.fileName)}</small>
                    </div>
                  </div>
                  <div className="sheet-controls">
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
                <div className="toolbar" aria-label="批注工具">
                  <div className="tools-left">
                    {Object.entries(BASE_TOOLS).map(([id, label]) => {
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
                  showRegion={showRegion}
                />
                <div className="stage-foot">
                  <span>
                    <span className="status-dot" /> 原始页序 · 第 {index + 1} 页
                  </span>
                  <button
                    type="button"
                    className="template-toggle"
                    onClick={() => setShowRegion((x) => !x)}
                    aria-pressed={showRegion}
                  >
                    {showRegion ? '隐藏答题框' : '显示答题框'}
                  </button>
                  <span>
                    {batch.kind === 'photo'
                      ? '照片比例 · 未标定纸张尺寸'
                      : `${rounded((displaySize(p).width * 25.4) / 72)} × ${rounded((displaySize(p).height * 25.4) / 72)} mm`}{' '}
                    · {displayAngle(p)}°
                  </span>
                </div>
                <div className="mobile-cta">
                  <button type="button" className="primary wide" onClick={() => setScreen('review')}>
                    打开本页复核 <ArrowRight size={16} />
                  </button>
                </div>
              </section>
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
                onApprove={() => commit((b) => pageApproval(b, index))}
                onReopen={() => change({ checked: false })}
                next={nextReview}
                interact={interact}
                panelHidden={screen !== 'review'}
              />
            </div>
          </>
        )}
      </main>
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
                五页虚构作答和随卷预设结果，可免 Key 查看。第 {index + 1} 页预设分数{' '}
                {doc?.fixture?.[index]?.score} / 25。
              </p>
              <nav className="reference-links">
                {[
                  ['practice.pdf', '原始扫描件'],
                  ['graded-example.pdf', '预设批阅件'],
                  ['red-example.pdf', '预设红色套印层'],
                ].map(([f, t]) => (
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
        <Modal name="配置 AI 助手" onClose={() => setModal(null)}>
          <ConnectionPanel
            config={ai.config.current}
            onSave={(c) => {
              ai.configure(c);
              if (afterConnect && batch) {
                if (batch.setup.confirmed) setModal('consent');
                else settings(true);
              } else setModal(null);
            }}
            onClear={() => {
              ai.configure({ key: '', model: ai.model });
              setModal(null);
            }}
          />
        </Modal>
      )}
      {modal === 'consent' && batch && doc && ai.connected && (
        <Modal name="确认本次裁片与费用" onClose={() => setModal(null)}>
          <ConsentPanel
            batch={batch}
            doc={doc}
            index={index}
            onSetup={() => settings(true)}
            onStart={(crops) => {
              setModal('assist');
              void ai.run(false, crops);
            }}
          />
        </Modal>
      )}
      {modal === 'setup' && session && batch && doc && p && (
        <Modal name="任务与模板" wide onClose={() => setModal(null)}>
          <SetupPanel
            batch={batch}
            doc={doc}
            p={p}
            onAnalyze={(signal) => scanPage(session, index, signal, null)}
            onCloudDraft={
              ai.connected
                ? (task, max, signal) =>
                    draftRubric(ai.config.current.key, task, max, { signal, model: ai.model })
                : null
            }
            onConfirm={confirmSetup}
            onClose={() => setModal(null)}
          />
        </Modal>
      )}
      {modal === 'intake' && batch && (
        <Modal name="验页与方向" wide onClose={() => setModal(null)}>
          <IntakePanel
            batch={batch}
            index={index}
            queue={ai.progress}
            onRun={() => void ai.run(false)}
            onRunOne={() => void ai.run(true)}
            onStop={ai.stop}
            onSelect={choose}
            onReview={() => setModal('assist')}
            onSetup={() => settings()}
          />
        </Modal>
      )}
      {modal === 'assist' && batch && doc && p && (
        <Modal name="AI 助手" wide onClose={() => setModal(null)}>
          <RunHistory batch={batch} index={index} active={!!ai.progress} />
          <button className="primary" disabled={!!ai.progress || !interact} onClick={beginReview}>
            <Sparkles size={15} />
            用我的 Key 重新批阅
          </button>
          <SuggestionPanel
            doc={doc}
            batch={batch}
            p={p}
            job={job}
            queue={ai.progress}
            onRun={() => void ai.run(true)}
            onStop={ai.stop}
            onDecide={(status, options) => {
              if (commit((b) => decide(b, index, status, options))) notify('已登记教师决定。');
            }}
            onPrev={() => choose(index - 1)}
            onNext={() => choose(index + 1)}
            onClose={() => {
              setModal(null);
              setScreen('review');
            }}
            onSetup={() => settings()}
          />
        </Modal>
      )}
      {modal === 'export' && batch && (
        <Modal name="导出批次" onClose={() => setModal(null)}>
          <p>导出按原始页序保留本次确认的方向和批注。</p>
          {n < batch.pages.length ? (
            <p className="modal-warn">还有 {batch.pages.length - n} 页未确认。完成复核后才能导出。</p>
          ) : (
            <p className="modal-good">
              <Check size={16} /> {n} 页均已确认
            </p>
          )}
          <div className="export-option">
            <FileText size={22} />
            <div>
              <strong>带批注的扫描件</strong>
              <small>扫描内容和红笔标记合并，供留档和屏幕检查。</small>
            </div>
            <button
              type="button"
              className="outline"
              disabled={n < batch.pages.length || !!pending}
              onClick={() => savePDF('annotated')}
            >
              下载 PDF
            </button>
          </div>
          <div className="export-option">
            <Layers3 size={22} />
            <div>
              <strong>红色套印层</strong>
              <small>透明纸面只包含红色标记。打印时选实际大小，不要适应纸张。</small>
            </div>
            <button
              type="button"
              className="primary"
              disabled={
                n < batch.pages.length ||
                !physical ||
                !testPrint ||
                !!redIssue ||
                !!pending ||
                !!mixedIssues
              }
              onClick={() => savePDF('red')}
            >
              下载套印
            </button>
          </div>
          {batch.kind === 'photo' && (
            <p className="modal-warn">照片未标定实体纸张尺寸，仅可导出屏幕批注件。</p>
          )}
          {batch.kind !== 'photo' && redIssue && (
            <p className="modal-warn">
              第 {redIssue.sourceIndex + 1} 页
              {!redIssue.meta.printSafe
                ? '存在裁剪、非零原点或特殊尺寸单位，不能安全套印。'
                : '尚未落分，请用纸面工具指定分数位置。'}
            </p>
          )}
          {!!mixedIssues && !redIssue && (
            <p className="modal-warn">
              批次混用了不同纸型或方向。为防纸堆错位，请按相同纸型、正向分批。
            </p>
          )}
          {batch.kind !== 'photo' && (
            <>
              <div className="calibration-note">
                <strong>物理校准与原纸身份只能人工核对</strong>
                <p>
                  先用同纸型废纸、同一纸盒与方向按实际大小试印。量标尺与角点位置；缩放或偏移超出可接受范围则停止。然后核对纸堆起页、页码和朝向。
                </p>
                <button className="outline compact" type="button" onClick={getCalibration}>
                  下载当前纸型校准页（不含原稿）
                </button>
              </div>
              <label className="modal-check">
                <input
                  type="checkbox"
                  checked={physical}
                  onChange={(e) => setPhysical(e.target.checked)}
                />
                <span>我已核对要套印的原纸身份、顺序、朝向及尺寸。</span>
              </label>
              <label className="modal-check">
                <input
                  type="checkbox"
                  checked={testPrint}
                  onChange={(e) => setTestPrint(e.target.checked)}
                />
                <span>我已用废纸按实际大小试印并检查比例与偏移。</span>
              </label>
            </>
          )}
        </Modal>
      )}

      {modal === 'coordinates' && p && (
        <Modal name="按纸面坐标落笔" onClose={() => setModal(null)}>
          <CoordinatesPanel
            kind={tool}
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
