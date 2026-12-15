import { useState, type FormEvent } from 'react';
import { PhoneCall } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { GateButton, GateError, GateInput, GateTextarea } from './gateUi';
import { visitUnitLabel, type GateVisit } from './gateTypes';

/**
 * "Confirm by intercom": the guard called the unit (intercom or phone) and the person who
 * answered agreed to let the visitor in. The server records it as an approval with method
 * INTERCOM, naming who confirmed (2–80 characters) and an optional note; it is audited and
 * the unit's app accounts are told. It is refused when the organization turns it off, once a
 * decision exists, or when the visit window has passed.
 */
export function IntercomConfirm({
  visit,
  gateId,
  onDone,
  onCancel,
  cancelLabel = 'Cancel',
}: {
  visit: Pick<GateVisit, 'id' | 'visitorName' | 'hostUnitCode' | 'hostUnitOccupant'>;
  gateId: number;
  onDone: (v: GateVisit) => void;
  onCancel?: () => void;
  cancelLabel?: string;
}) {
  const [confirmedBy, setConfirmedBy] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unit = visitUnitLabel(visit) ?? 'the host';
  const name = confirmedBy.trim();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (name.length < 2) return;
    setBusy(true);
    setError(null);
    try {
      onDone(await api.post<GateVisit>(`/gate/visits/${visit.id}/confirm-intercom`, { confirmedBy: name, note: note.trim() || undefined, gateId }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4 rounded-2xl border border-gold-400/50 bg-forest-950/60 p-4 sm:p-5" aria-label={`Confirm ${visit.visitorName} by intercom`}>
      <div className="flex items-start gap-3">
        <PhoneCall className="mt-0.5 size-6 shrink-0 text-gold-400" aria-hidden />
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-white">Confirm by intercom · {unit}</h3>
          <p className="mt-0.5 text-sm text-forest-200/80">
            Call the unit on the intercom or phone and ask whether {visit.visitorName} may come in. Record who confirmed: this is an audited approval in the unit’s name, not a bypass.
          </p>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <GateInput
          label="Who confirmed? (name)"
          required
          autoFocus
          minLength={2}
          maxLength={80}
          autoComplete="off"
          value={confirmedBy}
          onChange={(e) => setConfirmedBy(e.target.value)}
          placeholder="e.g. Mrs Nair, resident"
          hint="The person at the unit who agreed, at least 2 characters."
        />
        <GateTextarea
          label="Note (optional)"
          rows={2}
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="e.g. Called the flat intercom; asked to send the visitor up"
        />
      </div>
      {error && <GateError>{error}</GateError>}
      <div className="flex flex-wrap justify-end gap-2">
        {onCancel && <GateButton onClick={onCancel}>{cancelLabel}</GateButton>}
        <GateButton type="submit" variant="gold" loading={busy} disabled={name.length < 2} icon={<PhoneCall className="size-5" aria-hidden />}>
          Confirm and approve visit
        </GateButton>
      </div>
    </form>
  );
}
