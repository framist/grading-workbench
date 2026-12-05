import type { AssistanceResult, InkSuggestion } from './provider-contract';
import type { VisualReview, Usage } from './types';
import { ReviewResponseError } from './responseStream.ts';

interface Options {
  rounds: number;
  signal: AbortSignal;
  ensureCurrent(): void;
  render(result: AssistanceResult): Promise<string>;
  hash(image: string): Promise<string>;
  revise(result: AssistanceResult, image: string, onSend: () => void): Promise<{
    ink: InkSuggestion[]; usage: Usage | null; model: string;
  }>;
  record(pass: VisualReview): void;
}

export async function reviewAnnotatedPage(initial: AssistanceResult, options: Options) {
  let result = initial;
  const { rounds, ensureCurrent, signal, record } = options;
  for (let round = 1; round <= rounds && result.ink.length; round++) {
    signal.throwIfAborted();
    ensureCurrent();
    let pass: VisualReview = { round, status:'preparing', sent:false };
    record(pass);
    try {
      const image = await options.render(result);
      pass = { ...pass, imageHash:await options.hash(image) };
      signal.throwIfAborted();
      ensureCurrent();
      const revised = await options.revise(result,image,() => {
        signal.throwIfAborted();
        ensureCurrent();
        const sending: VisualReview = { ...pass, sent:true, status:'sent' };
        record(sending);
        pass = sending;
      });
      pass = { ...pass, usage:revised.usage, model:revised.model };
      signal.throwIfAborted();
      ensureCurrent();
      const changed = JSON.stringify(revised.ink) !== JSON.stringify(result.ink);
      record({ ...pass, status:changed ? 'changed' : 'unchanged' });
      if (!changed) break;
      result = { ...result, ink:revised.ink };
    } catch (error) {
      const cancelled = signal.aborted || (error instanceof Error && error.name === 'AbortError');
      record({ ...pass, status:cancelled ? 'cancelled' : 'failed',
        usage:error instanceof ReviewResponseError ? error.usage : pass.usage,
        error:String(error instanceof Error ? error.message : error).slice(0,240) });
      // A cancellation receipt from OpenAI ends only this follow-up. A teacher
      // cancellation or stale-page abort must still stop the original task.
      if (signal.aborted || (cancelled && !(error instanceof ReviewResponseError))) throw error;
      ensureCurrent();
      // Keep the last validated proposal available for the teacher if a follow-up fails.
      break;
    }
  }
  return result;
}
