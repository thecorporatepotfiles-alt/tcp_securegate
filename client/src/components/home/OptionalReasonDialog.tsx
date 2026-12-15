import { useEffect, useId, useState, type ReactNode } from 'react';
import { Button, Modal, Textarea, cx } from '../ui';

/**
 * Confirmation for a host's "Decline" (a visitor or a delivery). The reason is optional for the host:
 * a quick-pick or free text is recorded when given, otherwise `fallback` is sent (the server
 * keeps a short reason with every decline for the gate and the audit trail).
 */
export function OptionalReasonDialog({
  open,
  onClose,
  title,
  description,
  quickReasons,
  fallback,
  confirmLabel,
  loading,
  onConfirm,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  quickReasons: string[];
  fallback: string;
  confirmLabel: string;
  loading?: boolean;
  onConfirm: (reason: string) => void;
  children?: ReactNode;
}) {
  const [text, setText] = useState('');
  const groupId = useId();
  useEffect(() => {
    if (open) setText('');
  }, [open]);
  const reason = text.trim();
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title={title}
      description={description}
      footer={
        <>
          <Button onClick={onClose}>Keep it</Button>
          <Button variant="danger" data-autofocus loading={loading} onClick={() => onConfirm(reason.length >= 3 ? reason : fallback)}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
      <div role="group" aria-labelledby={groupId}>
        <p id={groupId} className="mb-2 text-[13px] font-medium text-ink-2">
          Reason <span className="font-normal text-ink-3">(optional)</span>
        </p>
        <div className="mb-3 flex flex-wrap gap-2">
          {quickReasons.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={text === r}
              onClick={() => setText((t) => (t === r ? '' : r))}
              className={cx(
                'min-h-9 rounded-full border px-3 py-1.5 text-[13px] font-medium transition-colors',
                text === r ? 'border-forest-600 bg-forest-50 text-forest-800' : 'border-line-strong bg-white text-ink-2 hover:bg-canvas',
              )}
            >
              {r}
            </button>
          ))}
        </div>
      </div>
      <Textarea
        label="Or write your own"
        rows={2}
        maxLength={300}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Shown to the gate and kept in the history"
        hint={reason.length > 0 && reason.length < 3 ? 'Too short to record; a standard reason will be used.' : undefined}
      />
    </Modal>
  );
}
