import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CreditCard, Plus, ScanLine } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { serverCopy } from '../lib/edition';
import { credentialTypeLabel, fmtDateTime } from '../lib/format';
import type { Row } from '../lib/types';
import { CREDENTIAL_TYPES } from '../../../shared/constants';
import { useAction } from './toast';
import { Button, CardHeader, Checkbox, EmptyState, Input, Modal, Notice, Select, Textarea } from './ui';
import { CredentialStatusBadge, SimulatedTag } from './status';

const TYPE_OPTIONS = CREDENTIAL_TYPES.filter((t) => t !== 'TEMPORARY_CARD').map((t) => ({ value: t, label: credentialTypeLabel(t) }));
const NUMBER_PATTERN = /^[A-Za-z0-9-]{6,40}$/;

/** Generate a random demo card or tag number (mock reader UID). */
export function mockCredentialNumber(prefix = 'RF'): string {
  const b = new Uint8Array(4);
  crypto.getRandomValues(b);
  return `${prefix}-${Array.from(b, (x) => x.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`;
}

function numberError(n: string): string | null {
  if (!n.trim()) return null;
  return NUMBER_PATTERN.test(n.trim()) ? null : 'Use 6–40 letters, digits and hyphens';
}

/** "now" in the value format of <input type="datetime-local">, in the browser's zone. */
function localNow(): string {
  const d = new Date();
  const pad = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function AssignCredentialModal({
  open,
  onClose,
  holderType,
  holderId,
  invalidate,
}: {
  open: boolean;
  onClose: () => void;
  holderType: 'PERSONNEL' | 'CONTRACTOR';
  holderId: number;
  invalidate: unknown[][];
}) {
  const [number, setNumber] = useState('');
  const [type, setType] = useState('RFID_CARD');
  const [temporary, setTemporary] = useState(false);
  const [validUntil, setValidUntil] = useState('');
  const [reason, setReason] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const reset = () => {
    setNumber('');
    setType('RFID_CARD');
    setTemporary(false);
    setValidUntil('');
    setReason('');
    setFailure(null);
  };
  const close = () => {
    reset();
    onClose();
  };
  const m = useAction((body: unknown) => api.post('/credentials', body), {
    success: 'Access card assigned',
    invalidate: [...invalidate, ['credentials']],
    silentError: true,
    onError: (e) => setFailure(errorMessage(e)),
    onSuccess: close,
  });
  const numErr = numberError(number);
  return (
    <Modal
      open={open}
      onClose={close}
      title="Assign access card"
      description="Type the number printed on the card or tag, or fill one in with the mock reader. No hardware is connected."
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button
            variant="primary"
            loading={m.isPending}
            disabled={number.trim().length < 6 || !!numErr || (temporary && !validUntil)}
            onClick={() => {
              setFailure(null);
              m.mutate({
                holderType,
                holderId,
                credentialNumber: number.trim(),
                credentialType: type,
                temporary,
                validUntil: validUntil ? new Date(validUntil).toISOString() : null,
                reason: reason.trim() || null,
              });
            }}
          >
            Assign card
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        {failure && (
          <Notice tone="danger" title="The card was not assigned">
            {failure}
          </Notice>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <Input
            label="Card or tag number"
            required
            autoComplete="off"
            value={number}
            onChange={(e) => setNumber(e.target.value.toUpperCase())}
            placeholder="e.g. RF-8F3A21C4"
            containerClassName="min-w-0 flex-1 basis-48"
            className="font-mono"
            error={numErr}
          />
          <Button
            icon={<ScanLine className="size-4" />}
            onClick={() => setNumber(mockCredentialNumber(temporary ? 'TC' : type === 'RFID_CARD' ? 'RF' : 'NF'))}
            aria-label="Fill in a number from the mock reader"
          >
            Mock reader
          </Button>
        </div>
        <Checkbox label="Temporary card" hint="Needs an expiry. A person can hold one permanent and one temporary card at a time." checked={temporary} onChange={setTemporary} />
        {!temporary && <Select label="Card or tag type" value={type} onChange={(e) => setType(e.target.value)} options={TYPE_OPTIONS} />}
        <Input
          label={temporary ? 'Valid until' : 'Valid until (optional)'}
          type="datetime-local"
          min={localNow()}
          required={temporary}
          value={validUntil}
          onChange={(e) => setValidUntil(e.target.value)}
          hint={temporary ? undefined : 'Leave blank for no expiry'}
        />
        <Textarea label="Note (optional)" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="e.g. New tenant; replacement for a damaged tag" />
        <p className="text-xs text-ink-3">
          <SimulatedTag /> {serverCopy('Personal details stay in the protected database', 'Personal details stay in the SecureGate database')}; the card carries only this number.
        </p>
      </div>
    </Modal>
  );
}

type StatusAction = 'BLOCK' | 'REPORT_LOST' | 'DEACTIVATE' | 'REACTIVATE';
const ACTION_TITLE: Record<StatusAction | 'REPLACE', string> = {
  BLOCK: 'Block card',
  REPORT_LOST: 'Report card lost',
  DEACTIVATE: 'Deactivate card',
  REACTIVATE: 'Reactivate card',
  REPLACE: 'Replace card',
};
const ACTION_BUTTON: Record<StatusAction | 'REPLACE', string> = {
  BLOCK: 'Block card',
  REPORT_LOST: 'Report lost',
  DEACTIVATE: 'Deactivate',
  REACTIVATE: 'Reactivate',
  REPLACE: 'Issue replacement',
};
const ACTION_NOTE: Record<StatusAction | 'REPLACE', { tone: 'warning' | 'info'; text: string }> = {
  BLOCK: { tone: 'warning', text: 'The gate will reject this card from now on, and a later attempt to use it raises an alert.' },
  REPORT_LOST: {
    tone: 'warning',
    text: 'The gate will reject this card from now on, and a later attempt to use it raises an alert. Issue a replacement when the holder needs one.',
  },
  DEACTIVATE: { tone: 'info', text: 'The gate rejects an inactive card. You can reactivate it later, for example when a tenant returns.' },
  REACTIVATE: { tone: 'info', text: 'The card is accepted at the gate again, within its validity dates.' },
  REPLACE: { tone: 'info', text: 'The new card becomes active at once and the old one is closed with the status you choose.' },
};

export function CredentialStatusModal({
  credential,
  action,
  onClose,
  invalidate,
}: {
  credential: Row | null;
  action: StatusAction | 'REPLACE' | null;
  onClose: () => void;
  invalidate: unknown[][];
}) {
  const [reason, setReason] = useState('');
  const [newNumber, setNewNumber] = useState('');
  const [newType, setNewType] = useState('RFID_CARD');
  const [markOldAs, setMarkOldAs] = useState('REPLACED');
  const [failure, setFailure] = useState<string | null>(null);
  const done = () => {
    setReason('');
    setNewNumber('');
    setMarkOldAs('REPLACED');
    setFailure(null);
    onClose();
  };
  const status = useAction((v: { id: number; action: string; reason: string }) => api.post(`/credentials/${v.id}/status`, { action: v.action, reason: v.reason }), {
    success: 'Access card updated',
    invalidate: [...invalidate, ['credentials']],
    silentError: true,
    onError: (e) => setFailure(errorMessage(e)),
    onSuccess: done,
  });
  const replace = useAction(
    (v: { id: number }) => api.post(`/credentials/${v.id}/replace`, { newCredentialNumber: newNumber.trim(), credentialType: newType, reason: reason.trim(), markOldAs }),
    {
      success: 'Replacement card issued',
      invalidate: [...invalidate, ['credentials']],
      silentError: true,
      onError: (e) => setFailure(errorMessage(e)),
      onSuccess: done,
    },
  );
  if (!credential || !action) return null;
  const isReplace = action === 'REPLACE';
  const numErr = isReplace ? numberError(newNumber) : null;
  const note = ACTION_NOTE[action];
  return (
    <Modal
      open
      onClose={done}
      title={ACTION_TITLE[action]}
      description={`${credential.credentialNumber}${credential.holderName ? ` · ${credential.holderName}` : ''}`}
      footer={
        <>
          <Button onClick={done}>Cancel</Button>
          <Button
            variant={action === 'BLOCK' || action === 'REPORT_LOST' ? 'danger' : 'primary'}
            disabled={reason.trim().length < 3 || (isReplace && (newNumber.trim().length < 6 || !!numErr))}
            loading={status.isPending || replace.isPending}
            onClick={() => {
              setFailure(null);
              if (isReplace) replace.mutate({ id: credential.id });
              else status.mutate({ id: credential.id, action, reason: reason.trim() });
            }}
          >
            {ACTION_BUTTON[action]}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        {failure && (
          <Notice tone="danger" title="Nothing was changed">
            {failure}
          </Notice>
        )}
        <Notice tone={note.tone}>{note.text}</Notice>
        {isReplace && (
          <>
            <div className="flex flex-wrap items-end gap-2">
              <Input
                label="New card or tag number"
                required
                autoComplete="off"
                value={newNumber}
                onChange={(e) => setNewNumber(e.target.value.toUpperCase())}
                containerClassName="min-w-0 flex-1 basis-48"
                className="font-mono"
                error={numErr}
              />
              <Button
                icon={<ScanLine className="size-4" />}
                onClick={() => setNewNumber(mockCredentialNumber(newType === 'RFID_CARD' ? 'RF' : 'NF'))}
                aria-label="Fill in a new number from the mock reader"
              >
                Mock reader
              </Button>
            </div>
            <Select label="New card or tag type" value={newType} onChange={(e) => setNewType(e.target.value)} options={TYPE_OPTIONS} />
            <Select
              label="Mark the old card as"
              value={markOldAs}
              onChange={(e) => setMarkOldAs(e.target.value)}
              options={[
                { value: 'REPLACED', label: 'Replaced (returned or damaged)' },
                { value: 'LOST', label: 'Lost' },
                { value: 'BLOCKED', label: 'Blocked' },
              ]}
            />
          </>
        )}
        <Textarea
          label="Reason"
          required
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          placeholder="Recorded in the card history and the audit trail"
          hint="At least 3 characters"
        />
      </div>
    </Modal>
  );
}

/** Access cards of one holder, with management actions; used on the people and staff & vendor records. */
export function CredentialPanel({
  credentials,
  holderType,
  holderId,
  canManage,
  assignBlockedReason,
  invalidate,
  title,
  subtitle,
}: {
  credentials: Row[];
  holderType: 'PERSONNEL' | 'CONTRACTOR';
  holderId: number;
  canManage: boolean;
  /** When set, the record cannot get a new card (e.g. it is inactive); shown instead of the Assign button. */
  assignBlockedReason?: string;
  invalidate: unknown[][];
  /** When given, the panel renders its own card header with the Assign button beside the title. */
  title?: ReactNode;
  subtitle?: ReactNode;
}) {
  const [assignOpen, setAssignOpen] = useState(false);
  const [target, setTarget] = useState<{ c: Row; a: StatusAction | 'REPLACE' } | null>(null);
  const canAssign = canManage && !assignBlockedReason;
  const assignButton = canAssign && (
    <Button size="sm" variant="primary" icon={<Plus className="size-4" />} onClick={() => setAssignOpen(true)}>
      Assign access card
    </Button>
  );
  const blockedNote = canManage && assignBlockedReason && <p className="text-xs text-ink-3">{assignBlockedReason}</p>;
  return (
    <div>
      {title ? (
        <>
          <CardHeader title={title} subtitle={subtitle} actions={assignButton || undefined} />
          {blockedNote && <div className="-mt-2 mb-3">{blockedNote}</div>}
        </>
      ) : (
        canManage && <div className="mb-3 flex flex-wrap items-center justify-end gap-2">{assignButton || blockedNote}</div>
      )}
      {credentials.length === 0 ? (
        <EmptyState
          icon={<CreditCard className="size-5" />}
          title="No access cards assigned"
          description={canAssign ? 'Assign a simulated RFID/NFC card or tag so this record can be verified at the gate.' : undefined}
        />
      ) : (
        <ul className="divide-y divide-line">
          {credentials.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
              <div className="min-w-0 flex-1 basis-56">
                <div className="flex flex-wrap items-center gap-2">
                  <Link to={`/credentials/${c.id}`} className="font-mono text-sm font-semibold text-ink hover:text-forest-700 hover:underline">
                    {c.credentialNumber}
                  </Link>
                  <CredentialStatusBadge status={c.status} />
                  {c.isTemporary ? <span className="text-xs font-medium text-gold-600">Temporary</span> : null}
                </div>
                <div className="mt-0.5 text-xs text-ink-3">
                  {credentialTypeLabel(c.credentialType)} · issued {fmtDateTime(c.issuedAt)}
                  {c.validUntil ? ` · valid until ${fmtDateTime(c.validUntil)}` : ''}
                  {c.statusReason ? ` · ${c.statusReason}` : ''}
                </div>
              </div>
              {canManage && (
                <div className="flex flex-wrap gap-1.5">
                  {c.status === 'ACTIVE' && (
                    <>
                      <Button size="sm" onClick={() => setTarget({ c, a: 'REPLACE' })}>
                        Replace
                      </Button>
                      <Button size="sm" onClick={() => setTarget({ c, a: 'REPORT_LOST' })}>
                        Report lost
                      </Button>
                      <Button size="sm" onClick={() => setTarget({ c, a: 'DEACTIVATE' })}>
                        Deactivate
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => setTarget({ c, a: 'BLOCK' })}>
                        Block
                      </Button>
                    </>
                  )}
                  {(c.status === 'INACTIVE' || c.status === 'BLOCKED') && (
                    <Button size="sm" onClick={() => setTarget({ c, a: 'REACTIVATE' })}>
                      Reactivate
                    </Button>
                  )}
                  {c.status === 'INACTIVE' && (
                    <Button size="sm" variant="danger" onClick={() => setTarget({ c, a: 'BLOCK' })}>
                      Block
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {canAssign && <AssignCredentialModal open={assignOpen} onClose={() => setAssignOpen(false)} holderType={holderType} holderId={holderId} invalidate={invalidate} />}
      <CredentialStatusModal credential={target?.c ?? null} action={target?.a ?? null} onClose={() => setTarget(null)} invalidate={invalidate} />
    </div>
  );
}
