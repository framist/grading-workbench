import * as Toast from '@radix-ui/react-toast';
import { LoaderCircle, ShieldCheck, X } from 'lucide-react';
import { useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { displaySystemMessage, t } from './i18n';

interface Props {
  notice: { id: number; text: string; error: boolean } | null;
  busy: string;
  modal: string | null;
  dismiss: (id: number) => void;
}

export function Notifications({notice, busy, modal, dismiss}: Props) {
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
  useLayoutEffect(() => {
    // A native modal makes controls elsewhere on the page inert.
    setDialog(modal ? document.querySelector<HTMLDialogElement>('dialog.modal') : null);
  }, [modal]);
  if (!notice && !busy) return null;
  return <Toast.Provider label={t('通知', 'Notification')} announcerContainer={dialog ?? document.body}>
    {notice && <Toast.Root key={notice.id} className={'toast' + (notice.error ? ' error' : '')}
      type={notice.error ? 'foreground' : 'background'} duration={notice.error ? 9000 : 5000}
      onOpenChange={open => { if (!open) dismiss(notice.id); }}>
      <ShieldCheck size={17} aria-hidden="true" />
      <Toast.Description asChild><span>{displaySystemMessage(notice.text)}</span></Toast.Description>
      <Toast.Close className="icon-button" aria-label={t('关闭提示', 'Dismiss notification')}><X size={15}/></Toast.Close>
    </Toast.Root>}
    {createPortal(<div className="toast-stack">
      {busy && <div className="toast desk-busy" role="status">
        <LoaderCircle size={15} className="spin" aria-hidden="true" />{displaySystemMessage(busy)}
      </div>}
      <Toast.Viewport className="toast-viewport" label={t('通知（{hotkey}）', 'Notifications ({hotkey})')} />
    </div>, dialog ?? document.body)}
  </Toast.Provider>;
}
