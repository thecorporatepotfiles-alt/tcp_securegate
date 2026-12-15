import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Building2, KeyRound, Pencil, Plus, Power, UserCog } from 'lucide-react';
import { ApiError, api, type Page } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useListParams } from '../../lib/useListParams';
import { fmtDateTime, shortSiteName } from '../../lib/format';
import type { LocationInfo, Row, UnitLookup } from '../../lib/types';
import { ROLES, ROLE_INFO, type RoleCode } from '../../../../shared/constants';
import { useAction } from '../../components/toast';
import { Avatar, Badge, Button, Card, Checkbox, DataTable, EmptyState, ErrorState, Field, FilterBar, Input, Modal, Notice, PageHeader, Pagination, Pill, SearchInput, Select } from '../../components/ui';
import { UnitPicker } from '../../components/UnitPicker';
import { fieldErrors } from '../../components/ops/common';

const DEFAULTS = { q: '', role: '', active: '', locationId: '' };

interface RolesResponse {
  roles: { code: RoleCode; name: string; allLocations: boolean; assignable: boolean }[];
}

/** The unit picked for a host account: enough to show "A-1204 · Mehta family" and to check its site. */
type PickedUnit = Pick<UnitLookup, 'id' | 'code'> & { occupantName?: string | null; locationId?: number };

const PASSWORD_HINT = 'At least 10 characters with letters and digits';
const weakPassword = (p: string) => p.length < 10 || !/[A-Za-z]/.test(p) || !/\d/.test(p);

function generatePassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const b = new Uint8Array(14);
  crypto.getRandomValues(b);
  const s = Array.from(b, (x) => chars[x % chars.length]).join('');
  return `${s.slice(0, 7)}-${s.slice(7)}7`;
}

const roleName = (code: string) => ROLE_INFO[code as RoleCode]?.name ?? code;

export default function UsersPage() {
  const { me } = useAuth();
  const { values, set, page, setPage } = useListParams(DEFAULTS);
  const pageSize = 25;
  const q = useQuery({ queryKey: ['admin', 'users', values, page], queryFn: () => api.get<Page<Row>>('/admin/users', { ...values, page, pageSize }) });
  const roles = useQuery({ queryKey: ['admin', 'roles'], queryFn: () => api.get<RolesResponse>('/admin/roles'), staleTime: 60_000 });
  const assignable = useMemo(() => (roles.data?.roles ?? []).filter((r) => r.assignable), [roles.data]);
  const locations = me?.locations ?? [];
  const siteName = (id: number) => locations.find((l) => l.id === id)?.name;
  const [editing, setEditing] = useState<Row | 'new' | null>(null);
  const [resetting, setResetting] = useState<Row | null>(null);
  const [toggling, setToggling] = useState<Row | null>(null);
  const toggle = useAction((u: Row) => api.patch(`/admin/users/${u.id}`, { isActive: !u.isActive }), {
    success: (_r) => 'User updated',
    invalidate: [['admin', 'users']],
    onSuccess: () => setToggling(null),
  });

  return (
    <>
      <PageHeader
        title="Users"
        subtitle={
          me?.user.role === 'SYSTEM_ADMIN'
            ? 'Every app account in the organization: office and site staff, gate staff, committee members, and resident and employee hosts.'
            : 'Accounts at your site. You can manage the roles your role is allowed to assign.'
        }
        actions={
          assignable.length > 0 && (
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>
              New user
            </Button>
          )
        }
      />
      <FilterBar>
        <SearchInput value={values.q} onChange={(v) => set({ q: v })} placeholder="Search name, username or unit" />
        <Select aria-label="Role" className="w-auto max-w-full" value={values.role} onChange={(e) => set({ role: e.target.value })} placeholder="All roles" options={ROLES.map((r) => ({ value: r, label: ROLE_INFO[r].name }))} />
        <Select
          aria-label="Status"
          className="w-auto"
          value={values.active}
          onChange={(e) => set({ active: e.target.value })}
          options={[
            { value: '', label: 'Active and inactive' },
            { value: 'true', label: 'Active' },
            { value: 'false', label: 'Inactive' },
          ]}
        />
        {locations.length > 1 && (
          <Select aria-label="Site" className="w-auto max-w-full" value={values.locationId} onChange={(e) => set({ locationId: e.target.value })} placeholder="All sites" options={locations.map((l) => ({ value: l.id, label: l.name }))} />
        )}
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
              empty={<EmptyState icon={<UserCog className="size-5" />} title="No users match" description="Adjust the filters, or create a user." />}
              columns={[
                {
                  key: 'name',
                  header: 'User',
                  render: (r) => (
                    <div className="flex items-center gap-3">
                      <span className="hidden sm:block">
                        <Avatar name={r.displayName} size={34} tone={r.role === 'GUARD' ? 'gold' : 'forest'} />
                      </span>
                      <div className="min-w-0">
                        <div className="font-medium">
                          {r.displayName} {r.isDemo ? <span className="ml-1 text-[11px] font-semibold text-gold-600 uppercase">demo</span> : null}
                        </div>
                        <div className="text-xs break-words text-ink-3">
                          {r.username}
                          {r.designation ? ` · ${r.designation}` : ''}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-2 sm:hidden">
                          {roleName(r.role)}
                          {!r.isActive && <Badge tone="neutral">Inactive</Badge>}
                        </div>
                        {r.unitCode && (
                          <div className="mt-1 md:hidden">
                            <HostUnit row={r} />
                          </div>
                        )}
                      </div>
                    </div>
                  ),
                },
                { key: 'role', header: 'Role', hideBelow: 'sm', render: (r) => roleName(r.role) },
                {
                  key: 'sites',
                  header: 'Site',
                  hideBelow: 'md',
                  render: (r) => (
                    <div className="flex flex-col items-start gap-1.5">
                      {r.allLocations ? (
                        <Pill>All sites</Pill>
                      ) : (
                        <span className="flex flex-wrap gap-1">
                          {(r.locationIds as number[]).map((id) => (
                            <span key={id} title={siteName(id)}>
                              <Pill className="whitespace-nowrap">{shortSiteName(siteName(id)) === '—' ? 'Other site' : shortSiteName(siteName(id))}</Pill>
                            </span>
                          ))}
                        </span>
                      )}
                      {r.unitCode && <HostUnit row={r} />}
                    </div>
                  ),
                },
                { key: 'gate', header: 'Assigned gate', hideBelow: 'lg', render: (r) => r.assignedGateName ?? '—' },
                { key: 'lastLogin', header: 'Last sign-in', hideBelow: 'lg', render: (r) => (r.lastLoginAt ? fmtDateTime(r.lastLoginAt) : 'Never') },
                { key: 'status', header: 'Status', hideBelow: 'sm', render: (r) => (r.isActive ? <Badge tone="success">Active</Badge> : <Badge tone="neutral">Inactive</Badge>) },
                {
                  key: 'actions',
                  header: <span className="sr-only">Actions</span>,
                  align: 'right',
                  render: (r) => {
                    const manageable = assignable.some((a) => a.code === r.role);
                    if (!manageable) return <span className="text-xs whitespace-nowrap text-ink-3">View only</span>;
                    const self = r.id === me?.user.id;
                    return (
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="ghost" aria-label={`Edit ${r.displayName}`} icon={<Pencil className="size-4" />} onClick={() => setEditing(r)} />
                        <Button size="sm" variant="ghost" aria-label={`Reset password for ${r.displayName}`} icon={<KeyRound className="size-4" />} onClick={() => setResetting(r)} />
                        {!self && (
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`${r.isActive ? 'Deactivate' : 'Activate'} ${r.displayName}`}
                            icon={<Power className={r.isActive ? 'size-4 text-bad' : 'size-4 text-ok'} />}
                            onClick={() => setToggling(r)}
                          />
                        )}
                      </div>
                    );
                  },
                },
              ]}
            />
            {q.data && <Pagination page={page} pageSize={pageSize} total={q.data.total} onPage={setPage} />}
          </>
        )}
      </Card>
      {editing && <UserModal user={editing === 'new' ? null : editing} roles={assignable} locations={locations} onClose={() => setEditing(null)} />}
      {resetting && <ResetPasswordModal user={resetting} onClose={() => setResetting(null)} />}
      <Modal
        open={!!toggling}
        onClose={() => setToggling(null)}
        title={toggling?.isActive ? 'Deactivate user' : 'Activate user'}
        description={toggling ? `${toggling.displayName} (${toggling.username})` : ''}
        footer={
          <>
            <Button onClick={() => setToggling(null)}>Cancel</Button>
            <Button variant={toggling?.isActive ? 'danger' : 'primary'} loading={toggle.isPending} onClick={() => toggling && toggle.mutate(toggling)}>
              {toggling?.isActive ? 'Deactivate' : 'Activate'}
            </Button>
          </>
        }
      >
        {toggling?.isActive ? (
          <Notice tone="warning">
            The user is signed out of all sessions immediately and cannot sign in until reactivated.
            {toggling.role === 'HOST' && ' Their unit is no longer asked about visitors and deliveries through this account.'}
          </Notice>
        ) : (
          <p className="text-sm text-ink-2">The user will be able to sign in again with their existing password.</p>
        )}
      </Modal>
    </>
  );
}

/**
 * A host account's unit as "A-1204 · Mehta family". The user list only carries the code, so the occupant
 * comes from the unit lookup (same cache as the unit picker); without units.view the code alone is shown.
 */
function HostUnit({ row }: { row: Row }) {
  const site = (row.locationIds as number[] | undefined)?.[0] ?? null;
  const q = useQuery({
    queryKey: ['lookup', 'units', site, row.unitCode as string],
    queryFn: () => api.get<UnitLookup[]>('/lookups/units', { locationId: site ?? undefined, q: row.unitCode }),
    enabled: !!row.unitCode,
    staleTime: 300_000,
    retry: false,
  });
  const match = q.data?.find((u) => u.id === row.unitId);
  // Wraps on narrow screens (UnitChip keeps the code on one line and truncates, which would widen the table).
  return (
    <span className="inline-flex max-w-full min-w-0 items-start gap-1.5 text-[13px] text-ink-2">
      <Building2 className="mt-0.5 size-3.5 shrink-0 text-ink-3" aria-hidden />
      <span className="min-w-0 break-words">
        <span className="font-semibold text-ink">{row.unitCode}</span>
        {match?.occupantName && <span> · {match.occupantName}</span>}
      </span>
    </span>
  );
}

/** Sites that have units (the management office has none). */
const unitSites = (locations: LocationInfo[]) => locations.filter((l) => l.kind !== 'HQ');

function UserModal({ user, roles, locations, onClose }: { user: Row | null; roles: RolesResponse['roles']; locations: LocationInfo[]; onClose: () => void }) {
  const editing = !!user;
  const hostSites = unitSites(locations);
  const initialRole = (user?.role as RoleCode) ?? roles.find((r) => r.code !== 'SYSTEM_ADMIN')?.code ?? roles[0]?.code ?? 'GUARD';
  const [form, setForm] = useState({
    username: user?.username ?? '',
    displayName: user?.displayName ?? '',
    designation: user?.designation ?? '',
    department: user?.department ?? '',
    role: initialRole,
    locationIds: (user?.locationIds as number[]) ?? (locations.length === 1 ? [locations[0].id] : []),
    primaryLocationId: user?.primaryLocationId ? String(user.primaryLocationId) : '',
    assignedGateId: user?.assignedGateId ? String(user.assignedGateId) : '',
    /** A host account's site: one site, the one its unit is at. */
    hostSiteId: (() => {
      const ids = (user?.locationIds as number[] | undefined) ?? [];
      const own = ids.find((id) => hostSites.some((s) => s.id === id));
      if (own) return String(own);
      return hostSites.length === 1 ? String(hostSites[0].id) : '';
    })(),
    password: '',
  });
  const [unit, setUnit] = useState<PickedUnit | null>(user?.unitId ? { id: user.unitId, code: user.unitCode ?? `#${user.unitId}` } : null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const roleInfo = ROLE_INFO[form.role];
  const isHost = form.role === 'HOST';

  // An existing host's unit arrives as a code only: load its occupant and site for the picker.
  const unitDetail = useQuery({
    queryKey: ['units', 'admin-user-unit', user?.unitId ?? null],
    queryFn: () => api.get<{ id: number; code: string; occupantName: string | null; locationId: number }>(`/units/${user!.unitId}`),
    enabled: !!user?.unitId,
    retry: false,
    staleTime: 60_000,
  });
  const filled = useRef(false);
  useEffect(() => {
    const d = unitDetail.data;
    if (!d || filled.current) return;
    filled.current = true;
    setUnit((u) => (u && u.id === d.id ? { id: d.id, code: d.code, occupantName: d.occupantName, locationId: d.locationId } : u));
    setForm((f) => (f.hostSiteId ? f : { ...f, hostSiteId: String(d.locationId) }));
  }, [unitDetail.data]);

  const siteLocationIds = isHost ? (form.hostSiteId ? [Number(form.hostSiteId)] : []) : form.locationIds;
  const gates = locations.filter((l) => roleInfo.allLocations || siteLocationIds.includes(l.id)).flatMap((l) => l.gates.map((g) => ({ ...g, locationName: l.name })));
  const save = useAction(
    (body: Record<string, unknown>) => (editing ? api.patch(`/admin/users/${user!.id}`, body) : api.post('/admin/users', body)),
    {
      success: editing ? 'User updated' : 'User created',
      invalidate: [['admin', 'users'], ['admin', 'roles'], ['lookup', 'units']],
      onSuccess: onClose,
      onError: (e) => {
        if (e instanceof ApiError && e.code === 'DUPLICATE_USERNAME') setErrors({ username: e.message });
        else if (e instanceof ApiError && /unit/i.test(e.message) && isHost) setErrors({ unitId: e.message });
        else setErrors(fieldErrors(e));
      },
    },
  );

  const changeRole = (role: RoleCode) =>
    setForm((f) => {
      const next = { ...f, role, assignedGateId: '' };
      // Moving between a host (one site) and another role keeps the chosen site where it makes sense.
      if (role === 'HOST' && !f.hostSiteId) {
        const candidate = f.locationIds.find((id) => hostSites.some((s) => s.id === id));
        if (candidate) next.hostSiteId = String(candidate);
      }
      if (role !== 'HOST' && f.role === 'HOST') {
        if (f.hostSiteId && f.locationIds.length === 0) next.locationIds = [Number(f.hostSiteId)];
        // A host's team is its unit code; it means nothing for site staff.
        if (unit && f.department.trim().toUpperCase() === unit.code.toUpperCase()) next.department = '';
      }
      return next;
    });

  const changeHostSite = (id: string) => {
    setForm((f) => ({ ...f, hostSiteId: id }));
    // A unit at another site cannot stay picked.
    if (unit && unit.locationId != null && String(unit.locationId) !== id) setUnit(null);
    setErrors((e) => ({ ...e, hostSiteId: '' }));
  };

  const pickUnit = (u: UnitLookup | null) => {
    setUnit(u ? { id: u.id, code: u.code, occupantName: u.occupantName, locationId: u.locationId } : null);
    // Picking a unit with "any site" selected sets the site to the unit's.
    if (u?.locationId && !form.hostSiteId) setForm((f) => ({ ...f, hostSiteId: String(u.locationId) }));
    setErrors((e) => ({ ...e, unitId: '' }));
  };

  const submit = () => {
    const errs: Record<string, string> = {};
    if (!editing && !/^[a-z0-9._-]{3,40}$/i.test(form.username)) errs.username = '3–40 letters, digits, dot, dash or underscore';
    if (!form.displayName.trim()) errs.displayName = 'Required';
    if (isHost) {
      if (!form.hostSiteId) errs.hostSiteId = 'Select the site';
      if (!unit) errs.unitId = 'Select the unit this account acts for';
    } else if (!roleInfo.allLocations && form.locationIds.length === 0) errs.locationIds = 'Assign at least one site';
    if (!editing && weakPassword(form.password)) errs.password = PASSWORD_HINT;
    setErrors(errs);
    if (Object.values(errs).some(Boolean)) return;
    const locationIds = roleInfo.allLocations ? [] : siteLocationIds;
    const primary = isHost ? locationIds[0] : form.primaryLocationId ? Number(form.primaryLocationId) : roleInfo.allLocations ? null : locationIds[0];
    const full: Record<string, unknown> = {
      displayName: form.displayName.trim(),
      designation: form.designation.trim() || null,
      // A host's team is its unit, as the lookups show it ("A-1204").
      department: isHost ? (unit?.code ?? null) : form.department.trim() || null,
      role: form.role,
      locationIds,
      primaryLocationId: primary ?? null,
      assignedGateId: isHost || !form.assignedGateId ? null : Number(form.assignedGateId),
      unitId: isHost ? (unit?.id ?? null) : null,
    };
    if (!editing) {
      save.mutate({ ...full, username: form.username.trim().toLowerCase(), password: form.password });
      return;
    }
    // Send only the fields that changed (PATCH semantics).
    const before: Record<string, unknown> = {
      displayName: user!.displayName,
      designation: user!.designation ?? null,
      department: user!.department ?? null,
      role: user!.role,
      locationIds: user!.allLocations ? [] : user!.locationIds,
      primaryLocationId: user!.primaryLocationId ?? null,
      assignedGateId: user!.assignedGateId ?? null,
      unitId: user!.unitId ?? null,
    };
    const sameIds = (a: unknown, b: unknown) => Array.isArray(a) && Array.isArray(b) && JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
    const changed = Object.fromEntries(Object.entries(full).filter(([k, v]) => (k === 'locationIds' ? !sameIds(v, before[k]) : JSON.stringify(v) !== JSON.stringify(before[k]))));
    if (Object.keys(changed).length === 0) {
      onClose();
      return;
    }
    save.mutate(changed);
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={editing ? `Edit ${user!.displayName}` : 'New user'}
      description={editing ? user!.username : 'Use fictional names in the demonstration environment.'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} onClick={submit}>
            {editing ? 'Save changes' : 'Create user'}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label="Username"
          required
          autoComplete="off"
          value={form.username}
          disabled={editing}
          onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))}
          error={errors.username}
          hint={editing ? 'The username cannot be changed' : undefined}
        />
        <Input label="Display name" required value={form.displayName} onChange={(e) => setForm((f) => ({ ...f, displayName: e.target.value }))} error={errors.displayName} />
        <Select
          label="Role"
          required
          containerClassName="sm:col-span-2"
          value={form.role}
          onChange={(e) => changeRole(e.target.value as RoleCode)}
          options={roles.map((r) => ({ value: r.code, label: r.name }))}
          hint={ROLE_INFO[form.role]?.description}
        />
        {isHost ? (
          <>
            <Input
              label="Relationship to the unit"
              containerClassName="sm:col-span-2"
              value={form.designation}
              placeholder="e.g. Resident (owner), Family member, Employee"
              onChange={(e) => setForm((f) => ({ ...f, designation: e.target.value }))}
              hint="Shown to gate staff next to the name when they pick a host."
            />
            <Select
              label="Site"
              required
              value={form.hostSiteId}
              onChange={(e) => changeHostSite(e.target.value)}
              placeholder={hostSites.length > 1 ? 'Select a site' : undefined}
              options={hostSites.map((l) => ({ value: l.id, label: l.name }))}
              error={errors.hostSiteId || null}
            />
            <UnitPicker
              label="Unit"
              required
              locationId={form.hostSiteId ? Number(form.hostSiteId) : null}
              value={unit}
              onChange={pickUnit}
              showHosts
              error={errors.unitId || null}
              hint={form.hostSiteId ? 'Search by unit code or occupant at this site.' : 'Search by unit code or occupant; the site follows the unit.'}
            />
            <Notice tone="info" className="sm:col-span-2" title="A host sees only their own unit">
              They invite and approve their unit’s visitors, decide on its deliveries and see its daily help, household and vehicles on My home. They cannot see other units or who is inside the
              site.
            </Notice>
          </>
        ) : (
          <>
            <Input label="Designation" value={form.designation} placeholder="e.g. Facility Manager, Security Guard" onChange={(e) => setForm((f) => ({ ...f, designation: e.target.value }))} />
            <Input label="Team" value={form.department} placeholder="e.g. Facility office, Security" onChange={(e) => setForm((f) => ({ ...f, department: e.target.value }))} />
            {roleInfo.allLocations ? (
              <Notice tone="info" className="sm:col-span-2">
                This role covers all sites.
              </Notice>
            ) : (
              <Field label="Sites" required error={errors.locationIds} className="sm:col-span-2">
                <div className="grid gap-2 rounded-lg border border-line p-3 sm:grid-cols-2" role="group" aria-label="Sites">
                  {locations.map((l) => (
                    <Checkbox
                      key={l.id}
                      label={l.name}
                      checked={form.locationIds.includes(l.id)}
                      onChange={(v) =>
                        setForm((f) => ({
                          ...f,
                          locationIds: v ? [...f.locationIds, l.id] : f.locationIds.filter((x) => x !== l.id),
                          primaryLocationId: !v && f.primaryLocationId === String(l.id) ? '' : f.primaryLocationId,
                          assignedGateId: !v && l.gates.some((g) => String(g.id) === f.assignedGateId) ? '' : f.assignedGateId,
                        }))
                      }
                    />
                  ))}
                </div>
              </Field>
            )}
            {!roleInfo.allLocations && form.locationIds.length > 1 && (
              <Select
                label="Main site"
                value={form.primaryLocationId}
                onChange={(e) => setForm((f) => ({ ...f, primaryLocationId: e.target.value }))}
                placeholder="First assigned site"
                options={locations.filter((l) => form.locationIds.includes(l.id)).map((l) => ({ value: l.id, label: l.name }))}
              />
            )}
            <Select
              label="Assigned gate"
              value={form.assignedGateId}
              onChange={(e) => setForm((f) => ({ ...f, assignedGateId: e.target.value }))}
              placeholder="None"
              options={gates.map((g) => ({ value: g.id, label: `${g.name} · ${shortSiteName(g.locationName)}` }))}
              hint={form.role === 'GUARD' ? 'The gate or reception desk this account opens by default' : undefined}
            />
          </>
        )}
        {editing && user!.role === 'HOST' && !isHost && (
          <Notice tone="warning" className="sm:col-span-2">
            This account will stop acting for {user!.unitCode ?? 'its unit'} and loses My home.
          </Notice>
        )}
        {!editing && (
          <PasswordField
            label="Initial password"
            className="sm:col-span-2"
            value={form.password}
            onChange={(v) => setForm((f) => ({ ...f, password: v }))}
            error={errors.password || null}
            hint="Share it securely; the user should change it after first sign-in."
          />
        )}
      </div>
    </Modal>
  );
}

function ResetPasswordModal({ user, onClose }: { user: Row; onClose: () => void }) {
  const [password, setPassword] = useState(generatePassword());
  const weak = weakPassword(password);
  const reset = useAction(() => api.post(`/admin/users/${user.id}/password`, { password }), { success: 'Password reset; the user was signed out everywhere', onSuccess: onClose });
  return (
    <Modal
      open
      onClose={onClose}
      title="Reset password"
      description={`${user.displayName} (${user.username})`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={reset.isPending} disabled={weak} onClick={() => reset.mutate(undefined)}>
            Reset password
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <PasswordField label="New password" value={password} onChange={setPassword} error={weak ? PASSWORD_HINT : null} />
        <p className="text-xs text-ink-3">The password is never written to the audit trail. Existing sessions for this user are revoked.</p>
      </div>
    </Modal>
  );
}

/** A password input with a Generate button on the same row (label, hint and error stay outside the row). */
function PasswordField({ label, value, onChange, error, hint, className }: { label: string; value: string; onChange: (v: string) => void; error?: string | null; hint?: string; className?: string }) {
  const id = useId();
  return (
    <Field label={label} required htmlFor={id} error={error} hint={hint} className={className}>
      <div className="flex gap-2">
        <Input id={id} autoComplete="new-password" spellCheck={false} className="min-w-0 flex-1 font-mono" value={value} aria-invalid={!!error} onChange={(e) => onChange(e.target.value)} />
        <Button onClick={() => onChange(generatePassword())}>Generate</Button>
      </div>
    </Field>
  );
}
