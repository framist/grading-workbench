import { t } from './i18n.ts';
import { responseInput, responseUsage, type Usage } from './billing.ts';

export type GradeProgress =
  | { phase: 'sending' | 'waiting' }
  | { reportedInput: number; phase?: never }
  | { phase: 'receiving'; visibleTokens: number; tokensPerSecond: number | null };

export class ReviewResponseError extends Error {
  usage: Usage | null;
  constructor(message: string, usage: Usage | null = null) {
    super(message);
    this.usage = usage;
  }
  static cancelled(message: string, usage: Usage | null) {
    const error = new ReviewResponseError(message, usage);
    error.name = 'AbortError';
    return error;
  }
}

export interface ResponseEnvelope {
  object?: string;
  status?: string;
  incomplete_details?: { reason?: string };
  model?: string;
  output?: { type: string; role: string; content?: { type: string; text?: string }[] }[];
  error?: { param?: string };
}

// Count only visible output_text deltas. Never retain or publish their content.
// Four UTF-8 bytes per token is a display approximation, independent of API usage.
function visibleOutputMeter(report?: (progress: GradeProgress) => void) {
  const encoder = new TextEncoder();
  let bytes = 0, reportedBytes = 0;
  let arrivedAt = 0, reportedAt = 0;
  let rate: number | null = null;
  let endedWithHighSurrogate = false;
  function publish() {
    if (!report || bytes === reportedBytes) return;
    const elapsed = arrivedAt - reportedAt;
    if (reportedBytes > 0 && elapsed >= 200) {
      const estimatedTokens = (bytes - reportedBytes) / 4;
      rate = Math.round(10 * estimatedTokens / (elapsed / 1000)) / 10;
    }
    reportedAt = arrivedAt;
    reportedBytes = bytes;
    report({ phase: 'receiving', visibleTokens: Math.ceil(bytes / 4), tokensPerSecond: rate });
  }
  return {
    add(delta: string) {
      if (!report || !delta) return;
      const first = delta.charCodeAt(0), last = delta.charCodeAt(delta.length - 1);
      bytes += encoder.encode(delta).byteLength;
      // Adjacent JSON deltas may contain the two escaped UTF-16 halves of one code point.
      if (endedWithHighSurrogate && first >= 0xdc00 && first <= 0xdfff) bytes -= 2;
      endedWithHighSurrogate = last >= 0xd800 && last <= 0xdbff;
      arrivedAt = performance.now();
      if (!reportedBytes || arrivedAt - reportedAt >= 200) publish();
    },
    flush: publish,
  };
}

const interrupted = () => new ReviewResponseError(t('流式响应中断，未收到终态回执。已发送的请求仍可能计费。', 'The response stream ended before a final receipt arrived. The request may still incur charges.'));
const malformed = () =>
  new ReviewResponseError(t('流式响应格式无效，请核对此轮用量。', 'The response stream has an invalid format. Check usage for this request.'));

// The terminal response alone supplies the grade, transcript and receipt. A closing
// socket, [DONE], or output_text.done cannot substitute for that envelope.
export async function readResponseStream(
  body: ReadableStream<Uint8Array> | null,
  signal: AbortSignal,
  report?: (progress: GradeProgress) => void,
): Promise<ResponseEnvelope> {
  if (!body) throw interrupted();
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const meter = visibleOutputMeter(report);
  let partialLine = '', previousCR = false;
  let eventName = '', data: string[] = [];
  let lastDeltaSequence = -1;
  let lastInput: number | null = null;
  function dispatch(): ResponseEnvelope | undefined {
    const name = eventName, payload = data.join('\n');
    eventName = '';
    data = [];
    if (!payload) return;
    if (payload === '[DONE]') throw interrupted();
    let event: {type?: unknown; delta?: unknown; sequence_number?: number; response?: ResponseEnvelope} | null;
    try {
      event = JSON.parse(payload);
    } catch {
      throw malformed();
    }
    if (!event || typeof event.type !== 'string' || (name && name !== 'message' && name !== event.type))
      throw malformed();
    switch (event.type) {
      case 'response.created':
      case 'response.queued':
      case 'response.in_progress': {
        const snapshot = event.response;
        if (!snapshot || (snapshot.object !== undefined && snapshot.object !== 'response')) return;
        const status = snapshot.status;
        if (status !== 'queued' && status !== 'in_progress') return;
        if (event.type !== 'response.created' && event.type !== 'response.' + status) return;
        const input = responseInput(snapshot);
        if (input !== null && input > 0 && input !== lastInput) {
          lastInput = input;
          report?.({reportedInput: input});
        }
        return;
      }
      case 'response.output_text.delta': {
        if (typeof event.delta !== 'string') throw malformed();
        if (typeof event.sequence_number === 'number' && Number.isSafeInteger(event.sequence_number)) {
          if (event.sequence_number <= lastDeltaSequence) return;
          lastDeltaSequence = event.sequence_number;
        }
        meter.add(event.delta);
        return;
      }
      case 'response.output_text.done':
        meter.flush();
        return;
      case 'response.completed':
      case 'response.failed':
      case 'response.incomplete':
      case 'response.cancelled':
        if (!event.response || event.response.status !== event.type.slice('response.'.length)) throw malformed();
        return event.response;
      case 'error':
        throw new ReviewResponseError(t('服务报告流式请求失败，请核对此轮用量。', 'The service reported a streaming failure. Check usage for this request.'),
          event.response?.status === 'failed' ? responseUsage(event.response) : null);
    }
  }

  // CR, LF and CRLF are all SSE line endings. CRLF and UTF-8 characters can
  // straddle byte chunks. Only a blank line dispatches the assembled event.
  function consume(text: string): ResponseEnvelope | undefined {
    if (!text) return;
    if (previousCR && text.startsWith('\n')) text = text.slice(1);
    previousCR = text.endsWith('\r');
    const lines = text.split(/\r\n?|\n/);
    lines[0] = partialLine + lines[0];
    partialLine = lines.pop()!;
    for (const line of lines) {
      if (line === '') {
        const terminal = dispatch();
        if (terminal) return terminal;
      } else if (line === 'data' || line.startsWith('data:')) {
        data.push(line.slice(5).replace(/^ /, ''));
      } else if (line === 'event' || line.startsWith('event:')) {
        eventName = line.slice(6).replace(/^ /, '');
      }
    }
  }

  const cancelReader = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancelReader, {once:true});
  try {
    signal.throwIfAborted();
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) {
        consume(decoder.decode());
        throw interrupted();
      }
      const terminal = consume(decoder.decode(chunk.value, {stream:true}));
      if (terminal) return terminal;
      signal.throwIfAborted();
    }
  } catch (error) {
    if (error instanceof ReviewResponseError) throw error;
    throw interrupted();
  } finally {
    signal.removeEventListener('abort', cancelReader);
    if (!signal.aborted) meter.flush();
    cancelReader();
    reader.releaseLock();
  }
}
