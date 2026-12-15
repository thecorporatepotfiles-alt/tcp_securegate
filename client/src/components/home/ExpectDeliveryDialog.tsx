import { useState, type FormEvent } from 'react';
import { ApiError, api } from '../../lib/api';
import { useMe } from '../../lib/auth';
import { addDaysStr, todayLocal, unitLabel, zonedIso } from '../../lib/format';
import { useAction } from '../toast';
import { Button, Input, Modal, Notice, Select } from '../ui';
import { HOME_KEY, type HomeUnit } from './homeTypes';
import { apiFieldErrors, focusFirstInvalid, roundedTime } from './homeFormat';

/** The courier is often unknown in advance; the gate sees this until the parcel arrives. */
const UNKNOWN_COURIER = 'Not known yet';

/**
 * "Expect a delivery": the host registers a parcel for its own unit in advance. When it arrives,
 * the gate lets it through without asking the unit again.
 */
export function ExpectDeliveryDialog({ open, onClose, unit }: { open: boolean; onClose: () => void; unit: HomeUnit }) {
  const me = useMe();
  const categories = me.options.deliveryCategories;
  const today = todayLocal();
  const blank = () => ({
    company: '',
    category: categories.find((c) => c.code === 'PARCEL')?.code ?? categories[0]?.code ?? '',
    description: '',
    itemCount: '1',
    date: today,
    time: roundedTime(60),
    courierName: '',
  });
  const [form, setForm] = useState(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);

  const save = useAction((body: Record<string, unknown>) => api.post<{ reference: string }>('/deliveries', body), {
    success: (r) => `Expected delivery ${r.reference} registered. The gate lets it through when it arrives.`,
    invalidate: [[...HOME_KEY], ['deliveries'], ['notifications']],
    silentError: true,
    onSuccess: () => {
      setForm(blank());
      setErrors({});
      onClose();
    },
    onError: (e) => {
      const fe = apiFieldErrors(e);
      setErrors(fe);
      setServerError(Object.keys(fe).length ? null : e instanceof ApiError ? e.message : 'The delivery could not be registered. Try again.');
      if (Object.keys(fe).length) focusFirstInvalid('expect-delivery');
    },
  });

  const set = (k: keyof ReturnType<typeof blank>) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setServerError(null);
    const errs: Record<string, string> = {};
    if (!form.company.trim()) errs.company = 'Enter the shop or courier service';
    if (!form.category) errs.category = 'Select a category';
    if (!form.description.trim()) errs.description = 'Say what is coming';
    const count = Number(form.itemCount);
    if (!Number.isInteger(count) || count < 1 || count > 999) errs.itemCount = '1 to 999';
    if (!form.date || form.date < today) errs.date = 'Pick today or a later date';
    else if (form.date > addDaysStr(today, 60)) errs.date = 'Up to 60 days ahead';
    setErrors(errs);
    if (Object.keys(errs).length) {
      focusFirstInvalid('expect-delivery');
      return;
    }
    save.mutate({
      company: form.company.trim(),
      category: form.category,
      description: form.description.trim(),
      itemCount: count,
      courierName: form.courierName.trim() || UNKNOWN_COURIER,
      expectedAt: zonedIso(form.date, form.time || '12:00'),
      recipientUnitId: unit.id,
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Expect a delivery"
      description={`For ${unitLabel(unit.code, unit.occupantName)}. When it arrives the gate lets it through without asking you again.`}
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          <Button variant="primary" type="submit" form="expect-delivery" loading={save.isPending}>
            Register delivery
          </Button>
        </>
      }
    >
      <form id="expect-delivery" onSubmit={submit} noValidate className="grid gap-4">
        {serverError && (
          <Notice tone="danger" title="Not registered">
            {serverError}
          </Notice>
        )}
        <Input label="From (shop or courier service)" required maxLength={120} value={form.company} onChange={set('company')} error={errors.company} placeholder="e.g. SwiftShip" />
        <div className="grid grid-cols-[minmax(0,1fr)_96px] gap-3">
          <Select label="Category" required value={form.category} onChange={set('category')} error={errors.category} options={categories.map((c) => ({ value: c.code, label: c.label }))} />
          <Input label="Items" type="number" inputMode="numeric" min={1} max={999} required value={form.itemCount} onChange={set('itemCount')} error={errors.itemCount} />
        </div>
        <Input label="What is it?" required maxLength={300} value={form.description} onChange={set('description')} error={errors.description} placeholder="e.g. Online order, groceries" />
        <div className="grid grid-cols-2 gap-3">
          <Input label="Expected on" type="date" required min={today} max={addDaysStr(today, 60)} value={form.date} onChange={set('date')} error={errors.date} />
          <Input label="Around" type="time" value={form.time} onChange={set('time')} error={errors.expectedAt} />
        </div>
        <Input label="Courier’s name (if known)" maxLength={120} value={form.courierName} onChange={set('courierName')} error={errors.courierName} autoComplete="off" />
      </form>
    </Modal>
  );
}
