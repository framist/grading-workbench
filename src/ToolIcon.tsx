import {
  ChevronUp, Circle, MessageSquareText, MousePointer2, PenLine,
  Type, Underline, X, createLucideIcon,
} from 'lucide-react';
import type { Tool } from './types';

const icons = {
  select: MousePointer2,
  underline: Underline,
  praise: createLucideIcon('PraiseWave', [['path', { d: 'M2 15q2.5-6 5 0t5 0t5 0t5 0', key: 'wave' }]]),
  refine: createLucideIcon('DashedUnderline', [
    ['path', { d: 'M6 4v5a6 6 0 0 0 12 0V4M3 20h4m3 0h4m3 0h4', key: 'line' }],
  ]),
  caret: ChevronUp,
  circle: Circle,
  strike: X,
  note: Type,
  comment: MessageSquareText,
  score: PenLine,
};

export function ToolIcon({ tool, size = 17 }: { tool: Tool; size?: number }) {
  const Icon = icons[tool];
  return <Icon className={tool === 'select' ? undefined : 'mark-icon'} size={size} aria-hidden="true" />;
}
