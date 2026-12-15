import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Pencil, Power } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDate, fmtDateTime, personTypeLabel, sameText } from '../lib/format';
import type { PersonDetail } from '../lib/types';
import { paths } from '../lib/paths';
import { useAction } from '../components/toast';
import { Avatar, Button, ButtonLink, Card, CardHeader, ErrorState, KeyValue, Modal, Notice, PageHeader, Pill, Spinner, Textarea } from '../components/ui';
import { PersonStatusBadge, PersonTypePill, PresenceBadge, UnitChip } from '../components/status';
import { CredentialPanel } from '../components/CredentialActions';
import { MovementTable } from '../components/MovementTable';
import { UnitLink, UnitSummaryCard } from '../components/people/unitSummary';

export default function PersonnelDetailPage() {
  const id = Number(useParams().id);
  const { can } = useAuth();
  const key = ['personnel', 'detail', id];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<PersonDetail>(`/personnel/${id}`) });
  const [statusOpen, setStatusOpen] = useState(false);
  const [reason, setReason] = useState('');
  const toggle = useAction((v: { status: string; reason: string }) => api.post(`/personnel/${id}/status`, v), {
    success: (r: any) => `Record ${r.status === 'ACTIVE' ? 'activated' : 'deactivated'}`,
    invalidate: [key, ['personnel', 'list'], ['personnel', 'count']],
    onSuccess: () => {
      setStatusOpen(false);
      setReason('');
    },
  });

  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const p = q.data;
  const nextStatus = p.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
  const isStaff = p.personType === 'SITE_STAFF';
  const typeLabel = personTypeLabel(p.personType);
  // "Employee" as a relationship only repeats the type.
  const relationship = p.relationship && !sameText(p.relationship, typeLabel) ? p.relationship : null;
  const otherSites = (p.authorizedLocations ?? []).filter((l) => l.id !== p.locationId);

  return (
    <>
      <PageHeader
        back={{ to: paths.people, label: 'People' }}
        eyebrow={relationship && !isStaff ? `${typeLabel} · ${relationship}` : typeLabel}
        title={
          <span className="flex flex-wrap items-center gap-3">
            <Avatar name={p.fullName} size={44} />
            <span className="min-w-0 break-words">{p.fullName}</span>
            <PersonStatusBadge status={p.status} />
          </span>
        }
        subtitle={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-mono">{p.memberCode}</span>
            {p.unitCode ? <UnitChip code={p.unitCode} occupant={p.unitOccupant} /> : p.department ? <span>{[p.department, relationship].filter(Boolean).join(' · ')}</span> : null}
          </span>
        }
        actions={
          p.canManage && (
            <>
              <ButtonLink to={paths.personEdit(id)} icon={<Pencil className="size-4" />}>
                Edit
              </ButtonLink>
              <Button variant={p.status === 'ACTIVE' ? 'danger' : 'primary'} icon={<Power className="size-4" />} onClick={() => setStatusOpen(true)}>
                {p.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
              </Button>
            </>
          )
        }
      />
      {p.status === 'INACTIVE' && (
        <Notice tone="warning" className="mb-5" title="Inactive record">
          Gate checks reject this person’s access cards while the record is inactive{p.statusReason ? `: ${p.statusReason}` : '.'}
        </Notice>
      )}
      <div className="grid items-start gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Record details" />
          <KeyValue
            items={[
              { label: 'Type', value: <PersonTypePill type={p.personType} /> },
              { label: 'Member ID', value: <span className="font-mono">{p.memberCode}</span> },
              { label: p.personType === 'EMPLOYEE' ? 'Office / shop' : 'Unit', value: <UnitLink id={p.unitId} code={p.unitCode} occupant={p.unitOccupant} />, hidden: !p.unitCode },
              { label: isStaff ? 'Role' : 'Relationship', value: relationship, hidden: !relationship },
              { label: 'Designation', value: p.designation, hidden: !p.designation },
              { label: 'Team', value: p.department, hidden: !p.department },
              { label: 'Site', value: p.locationName },
              {
                label: 'Other sites with access',
                value: otherSites.length ? (
                  <span className="flex flex-wrap gap-1">
                    {otherSites.map((l) => (
                      <Pill key={l.id}>{l.name}</Pill>
                    ))}
                  </span>
                ) : (
                  'None (own site only)'
                ),
              },
              { label: 'Access valid from', value: p.accessValidFrom ? fmtDate(p.accessValidFrom) : 'From registration' },
              { label: 'Access valid until', value: p.accessValidUntil ? fmtDate(p.accessValidUntil) : 'No end date' },
              { label: 'Notes', value: p.notes, hidden: !p.notes },
              { label: 'Last updated', value: fmtDateTime(p.updatedAt) },
            ]}
          />
        </Card>
        <div className="grid content-start gap-5">
          {p.unitId && p.unitCode && <UnitSummaryCard unitId={p.unitId} unitCode={p.unitCode} unitOccupant={p.unitOccupant} excludePersonId={p.id} personType={p.personType} />}
          <Card>
            <CardHeader title="Inside or outside" subtitle="Derived from the latest recorded gate event" />
            <div className="space-y-2">
              <PresenceBadge state={p.presenceState} />
              {p.presenceState === 'INSIDE' && (
                <p className="text-sm text-ink-2">
                  Inside{p.presenceLocation ? ` ${p.presenceLocation}` : ''} since {fmtDateTime(p.presenceSince)}
                </p>
              )}
              {p.presenceState === 'OUTSIDE' && (
                <p className="text-sm text-ink-2">
                  Last recorded exit {fmtDateTime(p.presenceSince)}
                  {p.presenceLocation ? ` at ${p.presenceLocation}` : ''}
                </p>
              )}
              <p className="text-xs text-ink-3">This status cannot be edited here. Corrections are recorded from the gate register and are audited.</p>
            </div>
          </Card>
        </div>
      </div>
      {can('credentials.view') && (
        <Card className="mt-5">
          <CredentialPanel
            title="Access cards and tags"
            subtitle="Simulated RFID/NFC cards and tags. Blocked, lost or inactive cards are rejected at the gate."
            credentials={p.credentials}
            holderType="PERSONNEL"
            holderId={id}
            canManage={can('credentials.manage') && p.canManage}
            assignBlockedReason={p.status !== 'ACTIVE' ? 'Activate the record to assign a new access card.' : undefined}
            invalidate={[key, ['personnel', 'list']]}
          />
        </Card>
      )}
      <Card className="mt-5" padded={false}>
        <div className="p-5 pb-0">
          <CardHeader title="Entry and exit history" subtitle="Most recent 100 movements at your sites" />
        </div>
        <MovementTable events={p.events} />
      </Card>

      <Modal
        open={statusOpen}
        onClose={() => setStatusOpen(false)}
        title={nextStatus === 'INACTIVE' ? 'Deactivate this record' : 'Activate this record'}
        description={`${p.fullName} · ${p.memberCode}`}
        footer={
          <>
            <Button onClick={() => setStatusOpen(false)}>Cancel</Button>
            <Button
              variant={nextStatus === 'INACTIVE' ? 'danger' : 'primary'}
              loading={toggle.isPending}
              disabled={reason.trim().length < 3}
              onClick={() => toggle.mutate({ status: nextStatus, reason })}
            >
              {nextStatus === 'INACTIVE' ? 'Deactivate' : 'Activate'}
            </Button>
          </>
        }
      >
        {nextStatus === 'INACTIVE' && (
          <Notice tone="warning" className="mb-4">
            From now on the gate rejects this person’s access cards. {p.unitCode ? 'Their unit and app accounts are not changed.' : ''}
          </Notice>
        )}
        <Textarea
          label="Reason"
          required
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. Moved out; left the company. Recorded in the audit trail."
          hint="At least 3 characters"
        />
      </Modal>
    </>
  );
}
