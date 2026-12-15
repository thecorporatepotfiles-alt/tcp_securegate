import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, type Page } from '../lib/api';
import { useAuth } from '../lib/auth';
import { serverCopy } from '../lib/edition';
import { credentialTypeLabel, fmtDateTime, personSubline, staffCategoryLabel } from '../lib/format';
import type { PersonRow, Row } from '../lib/types';
import { type CredentialStatus } from '../../../shared/constants';
import { Avatar, Button, Card, CardHeader, DataTable, ErrorState, KeyValue, Notice, PageHeader, Spinner, Timeline } from '../components/ui';
import { CredentialStatusBadge, PersonStatusBadge, ResultBadge, SimulatedTag } from '../components/status';
import { CardActionButtons, CredentialStatusModal, cardActions, type CardAction } from '../components/CredentialActions';
import { holderLink } from '../components/ops/common';
import { UnitLink } from '../components/people/unitSummary';
import { cardHistoryLabel, cardHolderTypeLabel, cardStatusLabel } from '../components/people/peopleText';

const HISTORY_TONE: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  ISSUED: 'success',
  ISSUED_AS_REPLACEMENT: 'success',
  REACTIVATED: 'success',
  BLOCKED: 'danger',
  REPORTED_LOST: 'danger',
  DEACTIVATED: 'warning',
  REPLACED: 'info',
  EXPIRED: 'neutral',
};

/** The holder's record (a person, or a staff & vendor record), when this account can see it. */
function useCardHolder(c: Row | undefined) {
  const { can } = useAuth();
  const isPerson = c?.holderType === 'PERSONNEL';
  const person = useQuery({
    queryKey: ['personnel', 'holder', c?.personnelId],
    queryFn: () => api.get<Page<PersonRow>>('/personnel', { q: c?.holderReference, pageSize: 5 }),
    enabled: !!c && isPerson && !!c.personnelId && can('personnel.view'),
    select: (d) => d.items.find((p) => p.id === c?.personnelId) ?? null,
    retry: false,
  });
  const staff = useQuery({
    queryKey: ['contractors', 'holder', c?.contractorId],
    queryFn: () => api.get<Page<Row>>('/contractors', { q: c?.holderReference, pageSize: 5 }),
    enabled: !!c && !isPerson && !!c.contractorId && can('contractors.view'),
    select: (d) => d.items.find((k) => k.id === c?.contractorId) ?? null,
    retry: false,
  });
  return { person: person.data ?? null, staff: staff.data ?? null };
}

/** Who holds the card: a resident, employee or site staff member (with their unit), or a staff & vendor record. */
function HolderCard({ c, person: p, staff: k }: { c: Row; person: PersonRow | null; staff: Row | null }) {
  const to = holderLink(c.holderType, c.personnelId, c.contractorId);
  const units: Row[] = k?.units ?? [];
  return (
    <Card>
      <CardHeader title="Holder" />
      <div className="flex items-start gap-3">
        <Avatar name={c.holderName} size={40} />
        <div className="min-w-0">
          {to ? (
            <Link to={to} className="font-medium text-ink hover:text-forest-700 hover:underline">
              {c.holderName}
            </Link>
          ) : (
            <span className="font-medium text-ink">{c.holderName ?? '—'}</span>
          )}
          <div className="font-mono text-xs text-ink-3">{c.holderReference}</div>
          <div className="mt-0.5 text-xs text-ink-2">
            {p ? personSubline(p.personType, p.relationship) : k ? [staffCategoryLabel(k.category), k.purpose].filter(Boolean).join(' · ') : cardHolderTypeLabel(c.holderType)}
          </div>
        </div>
      </div>
      {(p || k) && (
        <dl className="mt-4 grid gap-3 border-t border-line pt-3 text-sm">
          {p?.unitCode && (
            <div>
              <dt className="text-xs font-medium text-ink-3">{p.personType === 'EMPLOYEE' ? 'Office / shop' : 'Unit'}</dt>
              <dd className="mt-0.5">
                <UnitLink id={p.unitId} code={p.unitCode} occupant={p.unitOccupant} />
              </dd>
            </div>
          )}
          {p && !p.unitCode && p.department && (
            <div>
              <dt className="text-xs font-medium text-ink-3">Team</dt>
              <dd className="mt-0.5 text-ink">{p.department}</dd>
            </div>
          )}
          {k?.companyName && (
            <div>
              <dt className="text-xs font-medium text-ink-3">Agency / company</dt>
              <dd className="mt-0.5 text-ink">{k.companyName}</dd>
            </div>
          )}
          {k && units.length > 0 && (
            <div>
              <dt className="text-xs font-medium text-ink-3">Units served</dt>
              <dd className="mt-0.5 flex flex-col gap-0.5">
                {units.map((u) => (
                  <UnitLink key={u.id} id={u.id} code={u.code} occupant={u.occupantName} />
                ))}
              </dd>
            </div>
          )}
          <div>
            <dt className="text-xs font-medium text-ink-3">Site</dt>
            <dd className="mt-0.5 text-ink">{(p ?? k)?.locationName ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-ink-3">Record</dt>
            <dd className="mt-0.5">
              <PersonStatusBadge status={(p ?? k)?.status} />
            </dd>
          </div>
        </dl>
      )}
    </Card>
  );
}

export default function CredentialDetailPage() {
  const id = Number(useParams().id);
  const key = ['credentials', 'detail', id];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<Row>(`/credentials/${id}`) });
  const [action, setAction] = useState<CardAction | null>(null);
  const holder = useCardHolder(q.data);

  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const c = q.data;
  const status = c.status as CredentialStatus;
  const holderTo = holderLink(c.holderType, c.personnelId, c.contractorId);
  const blocked = ['BLOCKED', 'LOST', 'INACTIVE', 'REPLACED', 'EXPIRED'].includes(status);
  const typeLabel = credentialTypeLabel(c.credentialType);
  const holderRecord = holder.person ?? holder.staff;
  // A replacement can only be issued to an active record; when the record is not visible, the server decides.
  const actions = c.canManage ? cardActions(c, { holderActive: holderRecord ? holderRecord.status === 'ACTIVE' : undefined }) : [];

  return (
    <>
      <PageHeader
        back={{ to: '/credentials', label: 'Access cards' }}
        eyebrow={c.isTemporary ? 'Temporary access card' : 'Access card'}
        title={
          <span className="flex flex-wrap items-center gap-3">
            <span className="font-mono break-all">{c.credentialNumber}</span>
            <CredentialStatusBadge status={status} />
          </span>
        }
        subtitle={
          <>
            {typeLabel} held by{' '}
            {holderTo ? (
              <Link to={holderTo} className="font-medium text-forest-700 hover:underline">
                {c.holderName}
              </Link>
            ) : (
              c.holderName
            )}
          </>
        }
        actions={actions.length > 0 && <CardActionButtons actions={actions} onPick={setAction} />}
      />
      {blocked && (
        <Notice tone={status === 'BLOCKED' || status === 'LOST' ? 'danger' : 'warning'} className="mb-5" title={`This card is ${cardStatusLabel(status).toLowerCase()}`}>
          The gate rejects it{c.statusReason ? `: ${String(c.statusReason).trim().replace(/([^.!?])$/, '$1.')}` : '.'}
          {c.replacedById ? (
            <>
              {' '}
              <Link to={`/credentials/${c.replacedById}`} className="font-medium underline">
                View the replacement card
              </Link>
            </>
          ) : c.canManage && holderRecord && holderRecord.status !== 'ACTIVE' && !['REPLACED', 'EXPIRED'].includes(status) ? (
            ' Activate the holder’s record to issue a replacement.'
          ) : null}
        </Notice>
      )}
      <div className="grid items-start gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Card details" />
          <KeyValue
            items={[
              { label: 'Card number', value: <span className="font-mono break-all">{c.credentialNumber}</span> },
              { label: 'Type', value: `${typeLabel}${c.isTemporary && c.credentialType !== 'TEMPORARY_CARD' ? ' (temporary)' : ''}` },
              {
                label: 'Holder',
                value: holderTo ? (
                  <Link to={holderTo} className="text-forest-700 hover:underline">
                    {c.holderName}
                  </Link>
                ) : (
                  c.holderName
                ),
              },
              { label: c.holderType === 'PERSONNEL' ? 'Member ID' : 'Staff reference', value: <span className="font-mono">{c.holderReference}</span> },
              { label: 'Valid from', value: fmtDateTime(c.validFrom) },
              { label: 'Valid until', value: c.validUntil ? fmtDateTime(c.validUntil) : 'No expiry' },
              { label: 'Issued', value: `${fmtDateTime(c.issuedAt)}${c.issuedBy ? ` by ${c.issuedBy}` : ''}` },
              { label: 'Status reason', value: c.statusReason, hidden: !c.statusReason },
              {
                label: 'Replaces',
                value: c.replacesId ? (
                  <Link to={`/credentials/${c.replacesId}`} className="text-forest-700 hover:underline">
                    Previous card
                  </Link>
                ) : null,
                hidden: !c.replacesId,
              },
              {
                label: 'Replaced by',
                value: c.replacedById ? (
                  <Link to={`/credentials/${c.replacedById}`} className="text-forest-700 hover:underline">
                    Replacement card
                  </Link>
                ) : null,
                hidden: !c.replacedById,
              },
            ]}
          />
        </Card>
        <div className="grid content-start gap-5">
          <HolderCard c={c} person={holder.person} staff={holder.staff} />
          <Card>
            <CardHeader title="Card readers" subtitle={<SimulatedTag>Simulated in this prototype</SimulatedTag>} />
            <p className="text-sm leading-relaxed text-ink-2">
              The card stores only an opaque number. A reader added later would send that number to the same{' '}
              {serverCopy('server-side verification service', 'verification service (here running in this page)')} the gate screen uses, so every rule, alert and audit record
              applies unchanged. No hardware is connected, and no reader is claimed to be compatible.
            </p>
          </Card>
        </div>
      </div>
      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Card history" subtitle="Every issue, status change and replacement" />
          <Timeline
            items={(c.history as Row[]).map((h) => ({
              id: h.id,
              tone: HISTORY_TONE[h.action] ?? 'neutral',
              title: cardHistoryLabel(h.action),
              meta: `${fmtDateTime(h.createdAt)} · ${h.actor}${h.fromStatus || h.toStatus ? ` · ${h.fromStatus ? cardStatusLabel(h.fromStatus) : '—'} → ${h.toStatus ? cardStatusLabel(h.toStatus) : '—'}` : ''}`,
              body: h.reason,
            }))}
          />
        </Card>
        <Card padded={false}>
          <div className="p-5 pb-0">
            <CardHeader title="Recent gate checks" subtitle="The last 20 times this card was presented at a gate" />
          </div>
          <DataTable
            dense
            rows={c.recentUse as Row[]}
            rowKey={(r) => `${r.createdAt}-${r.gateName}`}
            empty={<p className="px-5 py-8 text-center text-sm text-ink-3">This card has not been presented at a gate yet.</p>}
            columns={[
              { key: 'createdAt', header: 'Time', render: (r) => <span className="whitespace-nowrap">{fmtDateTime(r.createdAt)}</span> },
              { key: 'gateName', header: 'Gate' },
              { key: 'resultCode', header: 'Result', render: (r) => <ResultBadge result={r.resultCode} /> },
            ]}
          />
        </Card>
      </div>
      <CredentialStatusModal credential={c} action={action} onClose={() => setAction(null)} invalidate={[key]} />
    </>
  );
}
