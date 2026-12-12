import * as Tooltip from '@radix-ui/react-tooltip';
import type { ReactElement } from 'react';
import './paper-tooltip.css';

export const PaperTooltipProvider = Tooltip.Provider;

export function PaperTooltip({text, children, side = 'right'}: {text?: string; children: ReactElement; side?: 'right' | 'top'}) {
  if (!text) return children;
  return <Tooltip.Root>
    <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
    <Tooltip.Portal>
      <Tooltip.Content className="paper-tooltip" side={side} sideOffset={7} collisionPadding={10}>
        {text}
        <Tooltip.Arrow className="paper-tooltip-arrow" width={9} height={5}/>
      </Tooltip.Content>
    </Tooltip.Portal>
  </Tooltip.Root>;
}
