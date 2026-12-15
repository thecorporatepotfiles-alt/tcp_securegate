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
import { PersonStatusBadge, PresenceBadge } from '../components/status';
import { CredentialPanel } from '../components/CredentialActions';
import { MovementTable } from '../components/MovementTable';

export default function PersonnelDetailPage() {
  const id = Number(useParams().id);
  const { can } = useAuth();
  const key = ['personnel', 'detail', id];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<PersonDetail>(`/personnel/${id}`) });
  const [statusOpen, setStatusOpen] = useState(false);
  const [reason, setReason] = useState('');
  const toggle = useAction((v: { status: string; reason: string }) => api.post(`/personnel/${id}/status`, v), {
    success: (r: any) => `Record ${r.status === 'ACTIVE' ? 'activated' : 'deactivated'}`,
    invalidate: [key, ['personnel', 'list']],
    onSuccess: () => {
      setStatusOpen(false);
      setReason('');
    },
  });

  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const p = q.data;
  const nextStatus = p.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';

  return (
    <>
      <PageHeader
        back={{ to: paths.people, label: 'People' }}
        eyebrow={personTypeLabel(p.personType)}
        title={
          <span className="flex flex-wrap items-center gap-3">
            <Avatar name={p.fullName} size={44} />
            {p.fullName}
            <PersonStatusBadge status={p.status} />
          </span>
        }
        subtitle={<span className="font-mono">{p.memberCode}</span>}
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
          Gate verification rejects this person while the record is inactive{p.statusReason ? ` — ${p.statusReason}` : ''}.
        </Notice>
      )}
      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Record details" />
          <KeyValue
            items={[
              { label: 'Type', value: personTypeLabel(p.personType) },
              { label: 'Member ID', value: <span className="font-mono">{p.memberCode}</span> },
              { label: 'Unit', value: p.unitCode ? [p.unitCode, p.unitOccupant].filter(Boolean).join(' · ') : null, hidden: !p.unitCode },
              { label: p.personType === 'SITE_STAFF' ? 'Role' : 'Relationship', value: p.relationship, hidden: !p.relationship || sameText(p.relationship, personTypeLabel(p.personType)) },
              { label: 'Designation', value: p.designation, hidden: !p.designation },
              { label: 'Team', value: p.department, hidden: !p.department },
              { label: 'Site', value: p.locationName },
              {
                label: 'Sites with access',
                value: (
                  <span className="flex flex-wrap gap-1">
                    {(p.authorizedLocations ?? []).map((l) => (
                      <Pill key={l.id}>{l.name}</Pill>
                    ))}
                  </span>
                ),
              },
              { label: 'Access valid from', value: fmtDate(p.accessValidFrom) },
              { label: 'Access valid until', value: p.accessValidUntil ? fmtDate(p.accessValidUntil) : 'No end date' },
              { label: 'Notes', value: p.notes },
              { label: 'Last updated', value: fmtDateTime(p.updatedAt) },
            ]}
          />
        </Card>
        <Card>
          <CardHeader title="Recorded movement status" subtitle="Derived from the latest valid gate event" />
          <div className="space-y-2">
            <PresenceBadge state={p.presenceState} />
            {p.presenceState && (
              <p className="text-sm text-ink-2">
                {p.presenceState === 'INSIDE' ? 'Inside' : 'Exited'} {p.presenceLocation ? `at ${p.presenceLocation}` : ''} since {fmtDateTime(p.presenceSince)}
              </p>
            )}
            <p className="text-xs text-ink-3">Status cannot be edited directly. Authorized corrections are made from the gate register and are audited.</p>
          </div>
        </Card>
      </div>
      {can('credentials.view') && (
        <Card className="mt-5">
          <CardHeader title="Access cards and tags" subtitle="Simulated RFID/NFC cards and tags. Blocked, lost or inactive cards are rejected at the gate." />
          <CredentialPanel credentials={p.credentials} holderType="PERSONNEL" holderId={id} canManage={can('credentials.manage') && p.canManage} invalidate={[key]} />
        </Card>
      )}
      <Card className="mt-5" padded={false}>
        <div className="p-5 pb-0">
          <CardHeader title="Entry–exit history" subtitle="Most recent 100 movements at your sites" />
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
            <Button variant={nextStatus === 'INACTIVE' ? 'danger' : 'primary'} loading={toggle.isPending} disabled={reason.trim().length < 3} onClick={() => toggle.mutate({ status: nextStatus, reason })}>
              {nextStatus === 'INACTIVE' ? 'Deactivate' : 'Activate'}
            </Button>
          </>
        }
      >
        {nextStatus === 'INACTIVE' && <Notice tone="warning" className="mb-4">Gate checks of this person's access cards will be rejected from now on.</Notice>}
        <Textarea label="Reason" required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Recorded in the audit trail" />
      </Modal>
    </>
  );
}
