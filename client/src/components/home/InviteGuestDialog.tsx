import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Clock, UserPlus } from 'lucide-react';
import { ApiError, api } from '../../lib/api';
import { addDaysStr, fmtDate, nowLocalTime, todayLocal, unitLabel } from '../../lib/format';
import { paths } from '../../lib/paths';
import type { VisitDecisionRoute } from '../../../../shared/constants';
import { useAction } from '../toast';
import { Button, Input, Modal, Notice, Textarea, cx } from '../ui';
import { HOME_KEY, isWorkplace, type HomeUnit } from './homeTypes';
import { addToTime, apiFieldErrors, focusFirstInvalid, roundedTime } from './homeFormat';
import { VisitPassView } from './VisitPassDialog';

interface CreatedVisit {
  id: number;
  reference: string;
  status: string;
  visitorName: string;
  decisionRoute: VisitDecisionRoute | null;
  approvingOfficerName: string | null;
  requiresSecurityCheck: number | boolean;
  pass: { passNumber: string } | null;
}

const blank = () => {
  const arrival = roundedTime(30);
  return { fullName: '', phone: '', company: '', purpose: '', visitDate: todayLocal(), arrivalTime: arrival, departureTime: addToTime(arrival, 120), vehicle: '', notes: '' };
};

/**
 * "Invite a guest" for the host's own unit. With auto-approval of host invites (the default) the visit
 * is approved at once and the pass is shown right here, ready to save as a QR image and share.
 * The draft is kept while the dialog is closed, until it is sent.
 */
export function InviteGuestDialog({ open, onClose, unit, autoApprove }: { open: boolean; onClose: () => void; unit: HomeUnit; autoApprove: boolean }) {
  const workplace = isWorkplace(unit.unitType);
  const [form, setForm] = useState(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedVisit | null>(null);
  const today = todayLocal();

  const save = useAction((body: Record<string, unknown>) => api.post<CreatedVisit>('/visits', body), {
    invalidate: [[...HOME_KEY], ['visits'], ['notifications']],
    silentError: true,
    onSuccess: (r) => {
      setCreated(r);
      setForm(blank());
      setErrors({});
    },
    onError: (e) => {
      const fe = apiFieldErrors(e);
      const mapped: Record<string, string> = {};
      for (const [k, v] of Object.entries(fe)) mapped[k.replace(/^visitor\./, '').replace(/^vehicle\.registration$/, 'vehicle')] = v;
      setErrors(mapped);
      setServerError(Object.keys(mapped).length ? null : e instanceof ApiError ? e.message : 'The invite could not be sent. Try again.');
      if (Object.keys(mapped).length) focusFirstInvalid('invite-guest');
    },
  });

  const set = (k: keyof ReturnType<typeof blank>) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setServerError(null);
    const errs: Record<string, string> = {};
    if (!form.fullName.trim()) errs.fullName = 'Enter your guest’s name';
    if (form.phone && !/^[+0-9 ()-]{6,20}$/.test(form.phone.trim())) errs.phone = 'Digits, spaces, +, - and brackets only';
    if (!form.purpose.trim()) errs.purpose = 'Say what the visit is for';
    if (!form.visitDate || form.visitDate < today) errs.visitDate = 'Pick today or a later date';
    else if (form.visitDate > addDaysStr(today, 90)) errs.visitDate = 'Up to 90 days ahead';
    if (!form.arrivalTime) errs.arrivalTime = 'Required';
    if (!form.departureTime) errs.departureTime = 'Required';
    else if (form.departureTime <= form.arrivalTime) errs.departureTime = 'Must be after the arrival time';
    else if (form.visitDate === today && form.departureTime <= nowLocalTime()) errs.departureTime = 'This time has already passed';
    if (form.vehicle.trim() && form.vehicle.trim().length < 4) errs.vehicle = 'Enter the full number';
    setErrors(errs);
    if (Object.keys(errs).length) {
      focusFirstInvalid('invite-guest');
      return;
    }
    save.mutate({
      locationId: unit.locationId,
      hostUnitId: unit.id,
      visitor: { fullName: form.fullName.trim(), phone: form.phone.trim() || null, company: form.company.trim() || null },
      purpose: form.purpose.trim(),
      visitDate: form.visitDate,
      arrivalTime: form.arrivalTime,
      departureTime: form.departureTime,
      vehicle: form.vehicle.trim() ? { registration: form.vehicle.trim().toUpperCase() } : null,
      notes: form.notes.trim() || null,
    });
  };

  const close = () => {
    onClose();
    // The result is shown once; the next "Invite a guest" starts with the (kept or fresh) form.
    window.setTimeout(() => setCreated(null), 0);
  };

  const purposes = workplace ? ['Client meeting', 'Interview', 'Vendor meeting', 'Training'] : ['Family visit', 'Friends visiting', 'Home repair or service', 'Tutor or class'];

  if (created) {
    const approved = created.status === 'APPROVED';
    return (
      <Modal
        key="result"
        open={open}
        onClose={close}
        title={approved && created.pass ? 'Pass ready to share' : 'Invite sent'}
        description={
          <>
            {created.visitorName} · {unitLabel(unit.code, unit.occupantName)} · <span className="whitespace-nowrap">Ref {created.reference}</span>
          </>
        }
        footer={
          <>
            <Button onClick={() => setCreated(null)} icon={<UserPlus className="size-4" />}>
              Invite another
            </Button>
            <Button variant="primary" onClick={close}>
              Done
            </Button>
          </>
        }
      >
        {approved && created.pass ? (
          <VisitPassView visitId={created.id} unit={unit} />
        ) : approved ? (
          <Notice tone="info" title="Approved">
            {workplace ? 'The pass is issued after the ID check at reception.' : 'The pass is issued after the ID check at the gate.'} You will be notified when it is ready.
          </Notice>
        ) : (
          <Notice tone="info" title="Waiting for approval">
            {created.decisionRoute === 'UNIT'
              ? 'Another host of your unit approves it in the app. You will be notified, and the pass appears under Expected visitors.'
              : created.decisionRoute === 'APPROVER'
                ? `${created.approvingOfficerName ?? 'The approver'} approves it. You will be notified when the pass is ready.`
                : 'The guard confirms it with your unit by intercom or phone when your guest arrives.'}
          </Notice>
        )}
        <p className="no-print mt-3 text-center text-xs text-ink-3">
          <Link to={paths.visit(created.id)} className="font-medium text-forest-700 underline">
            Open the visit
          </Link>{' '}
          to change your mind later: cancelling stops the pass at once.
        </p>
      </Modal>
    );
  }

  return (
    <Modal
      key="form"
      open={open}
      onClose={close}
      title="Invite a guest"
      description={
        autoApprove
          ? `For ${unitLabel(unit.code, unit.occupantName)}. Your invite is approved at once and the pass is ready to share.`
          : `For ${unitLabel(unit.code, unit.occupantName)}. The pass is issued once the invite is approved.`
      }
      footer={
        <>
          <Button onClick={close}>Close</Button>
          <Button variant="primary" type="submit" form="invite-guest" loading={save.isPending} icon={<CheckCircle2 className="size-4" />}>
            {autoApprove ? 'Invite and get pass' : 'Send invite'}
          </Button>
        </>
      }
    >
      <form id="invite-guest" onSubmit={submit} noValidate className="grid gap-4">
        {serverError && (
          <Notice tone="danger" title="Invite not sent">
            {serverError}
          </Notice>
        )}
        <Input label="Guest’s name" required autoComplete="off" maxLength={120} value={form.fullName} onChange={set('fullName')} error={errors.fullName} placeholder="Full name" />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Mobile number (optional)" type="tel" inputMode="tel" autoComplete="off" maxLength={20} value={form.phone} onChange={set('phone')} error={errors.phone} hint="Helps the guard find the invite." />
          {workplace && <Input label="Company (optional)" maxLength={120} value={form.company} onChange={set('company')} error={errors.company} />}
        </div>
        <div>
          <Input label="Purpose" required maxLength={200} value={form.purpose} onChange={set('purpose')} error={errors.purpose} placeholder={workplace ? 'e.g. Client meeting' : 'e.g. Family visit'} />
          <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Common purposes">
            {purposes.map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={form.purpose === p}
                onClick={() => setForm((f) => ({ ...f, purpose: p }))}
                className={cx(
                  'min-h-8 rounded-full border px-2.5 py-1 text-[12.5px] font-medium transition-colors',
                  form.purpose === p ? 'border-forest-600 bg-forest-50 text-forest-800' : 'border-line-strong bg-white text-ink-2 hover:bg-canvas',
                )}
              >
                {p}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Input
            label="Date"
            type="date"
            required
            min={today}
            max={addDaysStr(today, 90)}
            value={form.visitDate}
            onChange={set('visitDate')}
            error={errors.visitDate}
            containerClassName="col-span-2 sm:col-span-1"
            hint={form.visitDate === today ? 'Today' : form.visitDate ? fmtDate(form.visitDate) : undefined}
          />
          <Input label="Arriving" type="time" required value={form.arrivalTime} onChange={set('arrivalTime')} error={errors.arrivalTime} />
          <Input label="Leaving by" type="time" required value={form.departureTime} onChange={set('departureTime')} error={errors.departureTime} />
        </div>
        <Input label="Vehicle number (optional)" maxLength={20} autoComplete="off" value={form.vehicle} onChange={set('vehicle')} error={errors.vehicle} placeholder="e.g. KA 01 AB 1234" className="font-mono uppercase placeholder:font-sans placeholder:normal-case" />
        <Textarea label="Note for the gate (optional)" rows={2} maxLength={500} value={form.notes} onChange={set('notes')} placeholder="e.g. Elderly guest, please help with the lift" />
        <p className="flex items-start gap-1.5 text-xs text-ink-3">
          <Clock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          The pass works only on the chosen day and window. The guard still checks it and records the entry.
        </p>
      </form>
    </Modal>
  );
}
