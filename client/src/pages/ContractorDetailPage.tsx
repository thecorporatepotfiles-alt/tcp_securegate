import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Pencil, RefreshCcw } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { BROWSER_EDITION } from '../lib/edition';
import { fmtDate, fmtDateTime, fmtTime, todayLocal } from '../lib/format';
import { paths } from '../lib/paths';
import type { Row, ServedUnitRef } from '../lib/types';
import { useAction } from '../components/toast';
import { Avatar, Badge, Button, ButtonLink, Card, CardHeader, DataTable, EmptyState, ErrorState, KeyValue, Modal, Notice, PageHeader, Pill, Spinner } from '../components/ui';
import { PersonStatusBadge, PresenceBadge } from '../components/status';
import { CredentialPanel } from '../components/CredentialActions';
import { MovementTable } from '../components/MovementTable';
import { PassCard, PassPrintStyle } from '../components/visitors/PassCard';
import { hoursLabel } from '../components/visitors/helpers';
import { staffKindLabel } from '../components/staff/staffText';
import { UnitsServedList } from '../components/staff/UnitsServed';

export default function ContractorDetailPage() {
  const id = Number(useParams().id);
  const { can } = useAuth();
  const key = ['contractors', 'detail', id];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<Row>(`/contractors/${id}`) });
  const canManage = !!q.data?.canManage;
  const pass = useQuery({ queryKey: ['contractors', 'pass', id], queryFn: () => api.get<Row>(`/contractors/${id}/pass`), enabled: canManage });
  const [reissueOpen, setReissueOpen] = useState(false);
  const reissue = useAction(() => api.post(`/contractors/${id}/pass/reissue`), {
    success: 'New pass issued; the previous code no longer works',
    invalidate: [['contractors', 'pass', id]],
    onSuccess: () => setReissueOpen(false),
  });
  const today = todayLocal();

  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const c = q.data;
  const expired = c.validUntil < today;
  const upcoming = c.validFrom > today;
  const usable = c.status === 'ACTIVE' && c.companyStatus === 'ACTIVE' && !expired && !upcoming;
  const units = (c.units ?? []) as ServedUnitRef[];
  const attendance = c.attendanceToday as { firstEntryAt: string | null; lastExitAt: string | null; inside: boolean } | undefined;

  return (
    <>
      <PassPrintStyle />
      <PageHeader
        back={{ to: paths.staff, label: 'Staff & vendors' }}
        eyebrow={`${staffKindLabel(c.category)} · ${c.reference}`}
        title={
          <span className="flex flex-wrap items-center gap-3">
            <Avatar name={c.fullName} size={44} />
            <span className="min-w-0 break-words">{c.fullName}</span>
            <PersonStatusBadge status={c.status} />
            {c.status === 'ACTIVE' && expired && <Badge tone="danger">Expired</Badge>}
            {c.status === 'ACTIVE' && upcoming && <Badge tone="warning">Not yet valid</Badge>}
          </span>
        }
        subtitle={[c.purpose, c.companyName].filter(Boolean).join(' · ')}
        actions={
          canManage && (
            <ButtonLink to={paths.staffEdit(id)} icon={<Pencil className="size-4" />}>
              Edit
            </ButtonLink>
          )
        }
      />
      {!usable && (
        <Notice tone="warning" className="no-print mb-5" title="Refused at the gate">
          {c.status !== 'ACTIVE'
            ? `The record is ${String(c.status).toLowerCase()}${c.statusReason ? `: ${c.statusReason}` : ''}.`
            : c.companyStatus !== 'ACTIVE'
              ? 'The agency or company is inactive.'
              : expired
                ? `The validity ended on ${fmtDate(c.validUntil)}.`
                : `The validity starts on ${fmtDate(c.validFrom)}.`}{' '}
          Someone already inside can still be recorded leaving.
        </Notice>
      )}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="no-print grid min-w-0 content-start gap-5">
          <Card>
            <CardHeader title="Units served" subtitle={units.length ? 'Their hosts see the attendance on My home and are told of entries and exits.' : undefined} />
            <UnitsServedList units={units} linked={can('units.view')} />
          </Card>
          <Card>
            <CardHeader title="Access details" />
            <KeyValue
              items={[
                { label: 'Role or service', value: c.purpose },
                { label: 'Kind', value: <Pill>{staffKindLabel(c.category)}</Pill> },
                { label: 'Agency or company', value: <span>{c.companyName}{c.companyStatus !== 'ACTIVE' && <Badge tone="danger" className="ml-2">Inactive</Badge>}</span> },
                { label: 'Site', value: c.locationName },
                { label: 'Days and hours', value: hoursLabel(c.windowStart, c.windowEnd, c.allowedDays) },
                { label: 'Valid', value: `${fmtDate(c.validFrom)} – ${fmtDate(c.validUntil)}` },
                { label: 'Sponsored by', value: c.sponsoringDepartment },
                { label: 'Contact account', value: c.sponsorName ?? '—' },
                { label: 'Phone', value: c.phone ?? '—' },
                { label: 'Last updated', value: fmtDateTime(c.updatedAt) },
                { label: 'Status reason', value: c.statusReason, hidden: !c.statusReason },
                { label: 'Notes', value: c.notes, hidden: !c.notes },
              ]}
            />
          </Card>
          {can('credentials.view') && (
            <Card>
              <CardHeader title="Access cards" subtitle="Optional card or tag; the QR pass works too." />
              <CredentialPanel credentials={c.credentials} holderType="CONTRACTOR" holderId={id} canManage={can('credentials.manage') && canManage} invalidate={[key]} />
            </Card>
          )}
          <Card padded={false}>
            <div className="p-5 pb-0">
              <CardHeader title="Temporary passes" subtitle="Short-term passes issued to this person" />
            </div>
            <DataTable<Row>
              dense
              rows={c.temporaryAccess as Row[]}
              rowKey={(t) => t.id}
              rowHref={(t) => paths.tempPass(t.id)}
              empty={<EmptyState title="No temporary pass issued" />}
              columns={[
                { key: 'reference', header: 'Reference', render: (t) => <span className="font-mono text-xs">{t.reference}</span> },
                { key: 'reason', header: 'Reason', render: (t) => t.reason },
                { key: 'valid', header: 'Valid', hideBelow: 'md', render: (t) => <span className="text-xs">{fmtDateTime(t.validFrom)} → {fmtDateTime(t.validUntil)}</span> },
                { key: 'status', header: 'Status', render: (t) => <PersonStatusBadge status={t.status} /> },
              ]}
            />
          </Card>
          <Card padded={false}>
            <div className="p-5 pb-0">
              <CardHeader title="Entries and exits" subtitle="At any gate of your sites (latest 100)" />
            </div>
            <MovementTable events={c.events} />
          </Card>
        </div>
        <div className="grid min-w-0 content-start gap-5">
          <Card className="no-print">
            <CardHeader title="Today" />
            <div className="flex flex-wrap items-center gap-3">
              <PresenceBadge state={attendance?.inside ? 'INSIDE' : c.presenceState} />
              <span className="text-sm text-ink-2">
                {attendance?.firstEntryAt ? `In ${fmtTime(attendance.firstEntryAt)}` : 'Not in today'}
                {attendance?.lastExitAt ? ` · Out ${fmtTime(attendance.lastExitAt)}` : ''}
              </span>
            </div>
            {c.lastMovementAt && <p className="mt-2 text-xs text-ink-3">Last entry or exit {fmtDateTime(c.lastMovementAt)}</p>}
          </Card>
          {canManage &&
            (pass.isLoading ? (
              <Card>
                <Spinner label="Loading pass…" />
              </Card>
            ) : pass.data ? (
              <>
                <PassCard
                  kind="Staff & vendor pass"
                  title={pass.data.fullName}
                  reference={pass.data.reference}
                  qrSvg={pass.data.qrSvg}
                  token={pass.data.token}
                  status={usable ? <Badge tone="success">Valid</Badge> : <Badge tone="danger">Not currently valid</Badge>}
                  lines={[
                    { label: 'Role', value: c.purpose },
                    { label: 'Agency', value: pass.data.companyName },
                    { label: 'Site', value: pass.data.locationName },
                    { label: 'Units', value: units.map((u) => u.code).join(', ') || '—' },
                    { label: 'Valid', value: `${fmtDate(pass.data.validFrom)} – ${fmtDate(pass.data.validUntil)}` },
                    { label: 'Hours', value: hoursLabel(c.windowStart, c.windowEnd, c.allowedDays) },
                  ]}
                />
                <div className="no-print flex justify-center">
                  <Button size="sm" variant="ghost" icon={<RefreshCcw className="size-3.5" />} onClick={() => setReissueOpen(true)}>
                    Reissue pass (invalidate current code)
                  </Button>
                </div>
              </>
            ) : (
              <ErrorState error={pass.error} onRetry={() => pass.refetch()} />
            ))}
        </div>
      </div>
      <Modal
        open={reissueOpen}
        onClose={() => setReissueOpen(false)}
        title="Reissue the pass?"
        description="Use this if a printed pass is lost or may have been copied."
        footer={
          <>
            <Button onClick={() => setReissueOpen(false)}>Cancel</Button>
            <Button variant="danger" loading={reissue.isPending} onClick={() => reissue.mutate(undefined)}>
              Reissue pass
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-2">The current QR code stops working at once. {BROWSER_EDITION ? 'Save' : 'Print'} or share the new pass with {c.fullName}. This is recorded in the audit trail.</p>
      </Modal>
    </>
  );
}
