import { useQuery } from '@tanstack/react-query';
import { CreditCard } from 'lucide-react';
import { api, type Page } from '../lib/api';
import { serverCopy } from '../lib/edition';
import { useLocationScope } from '../lib/location';
import { useListParams } from '../lib/useListParams';
import { credentialTypeLabel, fmtDateTime } from '../lib/format';
import type { Row } from '../lib/types';
import { CREDENTIAL_STATUSES, CREDENTIAL_TYPES } from '../../../shared/constants';
import { Card, DataTable, EmptyState, ErrorState, FilterBar, Notice, PageHeader, Pagination, SearchInput, Select } from '../components/ui';
import { CredentialStatusBadge, SimulatedTag } from '../components/status';
import { InlineLink, holderLink } from '../components/ops/common';
import { FILTER_SELECT, cardHolderTypeLabel, cardStatusLabel } from '../components/people/peopleText';

const DEFAULTS = { q: '', status: '', type: '', holderType: '', temporary: '', sort: '', dir: 'desc', locationId: '' };

/** Register of access cards and tags issued to people and to staff & vendors. */
export default function CredentialsPage() {
  const { locationId } = useLocationScope();
  const { values, set, page, setPage } = useListParams(DEFAULTS);
  const pageSize = 25;
  // Only "temporary cards" is offered as a filter: the server reads any non-empty value of `temporary` as true.
  const temporary = values.temporary === 'true' ? 'true' : '';
  const query = { ...values, temporary, page, pageSize, locationId: values.locationId || locationId };
  const q = useQuery({
    queryKey: ['credentials', 'list', query],
    queryFn: () => api.get<Page<Row>>('/credentials', query),
  });

  return (
    <>
      <PageHeader
        eyebrow="Residents & units"
        title="Access cards"
        subtitle="Every RFID/NFC access card and tag issued to residents, employees, site staff and staff & vendors. Issue a new card from the person’s or staff member’s record."
        actions={<SimulatedTag>Mock reader · no hardware</SimulatedTag>}
      />
      <Notice tone="info" className="mb-4" title="What a card carries">
        Only an opaque number. {serverCopy('Personal details stay in the protected database.', 'Personal details stay in the SecureGate database, not on the card.')} Readers added
        later would send the same number to the existing verification service; no hardware is connected or claimed to be compatible.
      </Notice>
      <FilterBar>
        <SearchInput value={values.q} onChange={(v) => set({ q: v })} placeholder="Search card number, holder or member ID" />
        <Select
          aria-label="Card status"
          className={FILTER_SELECT}
          value={values.status}
          onChange={(e) => set({ status: e.target.value })}
          placeholder="All statuses"
          options={CREDENTIAL_STATUSES.map((s) => ({ value: s, label: cardStatusLabel(s) }))}
        />
        <Select
          aria-label="Card or tag type"
          className={FILTER_SELECT}
          value={values.type}
          onChange={(e) => set({ type: e.target.value })}
          placeholder="All card and tag types"
          options={CREDENTIAL_TYPES.map((t) => ({ value: t, label: credentialTypeLabel(t) }))}
        />
        <Select
          aria-label="Holder"
          className={FILTER_SELECT}
          value={values.holderType}
          onChange={(e) => set({ holderType: e.target.value })}
          options={[
            { value: '', label: 'All holders' },
            { value: 'PERSONNEL', label: 'Residents, employees & site staff' },
            { value: 'CONTRACTOR', label: 'Staff & vendors' },
          ]}
        />
        <Select
          aria-label="Permanent or temporary"
          className={FILTER_SELECT}
          value={temporary}
          onChange={(e) => set({ temporary: e.target.value })}
          options={[
            { value: '', label: 'Permanent & temporary' },
            { value: 'true', label: 'Temporary cards only' },
          ]}
        />
      </FilterBar>
      <Card padded={false}>
        {q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <>
            <DataTable
              loading={q.isFetching && !q.data}
              rows={q.data?.items ?? []}
              rowKey={(r) => r.id}
              rowHref={(r) => `/credentials/${r.id}`}
              sort={{ key: values.sort, dir: values.dir as 'asc' | 'desc' }}
              onSort={(sort, dir) => set({ sort, dir })}
              empty={
                <EmptyState
                  icon={<CreditCard className="size-5" />}
                  title="No access cards match"
                  description="Clear the filters, or issue a card from a person’s or staff member’s record."
                />
              }
              columns={[
                {
                  key: 'number',
                  header: 'Card number',
                  sortKey: 'number',
                  render: (r) => (
                    <div>
                      <span className="font-mono text-[13px] font-semibold whitespace-nowrap">{r.credentialNumber}</span>
                      {/* Narrow screens: the type (and on phones the status) sit under the number, as their columns are hidden. */}
                      <div className="text-xs text-ink-3 lg:hidden">
                        {credentialTypeLabel(r.credentialType)}
                        {r.isTemporary && r.credentialType !== 'TEMPORARY_CARD' ? ' · temporary' : ''}
                      </div>
                      <div className="mt-1 sm:hidden">
                        <CredentialStatusBadge status={r.status} />
                      </div>
                    </div>
                  ),
                },
                {
                  key: 'holder',
                  header: 'Holder',
                  sortKey: 'holder',
                  render: (r) => {
                    const to = holderLink(r.holderType, r.personnelId, r.contractorId);
                    return (
                      <div className="min-w-0">
                        {to ? <InlineLink to={to}>{r.holderName ?? '—'}</InlineLink> : (r.holderName ?? '—')}
                        <div className="font-mono text-xs whitespace-nowrap text-ink-3">{r.holderReference}</div>
                      </div>
                    );
                  },
                },
                { key: 'holderType', header: 'Holder type', hideBelow: 'md', render: (r) => cardHolderTypeLabel(r.holderType) },
                {
                  key: 'type',
                  header: 'Type',
                  hideBelow: 'lg',
                  render: (r) => (
                    <span>
                      {credentialTypeLabel(r.credentialType)}
                      {r.isTemporary && r.credentialType !== 'TEMPORARY_CARD' ? <span className="ml-1 text-xs font-medium text-gold-600">· temporary</span> : null}
                    </span>
                  ),
                },
                { key: 'status', header: 'Status', sortKey: 'status', hideBelow: 'sm', render: (r) => <CredentialStatusBadge status={r.status} /> },
                {
                  key: 'validUntil',
                  header: 'Valid until',
                  hideBelow: 'lg',
                  render: (r) => (r.validUntil ? <span className="whitespace-nowrap">{fmtDateTime(r.validUntil)}</span> : <span className="text-ink-3">No expiry</span>),
                },
                { key: 'issuedAt', header: 'Issued', sortKey: 'issuedAt', hideBelow: 'md', render: (r) => <span className="whitespace-nowrap">{fmtDateTime(r.issuedAt)}</span> },
              ]}
            />
            {q.data && <Pagination page={page} pageSize={pageSize} total={q.data.total} onPage={setPage} />}
          </>
        )}
      </Card>
    </>
  );
}
