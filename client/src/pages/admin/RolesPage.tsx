import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Lock, Save } from 'lucide-react';
import { api } from '../../lib/api';
import { serverCopy } from '../../lib/edition';
import { useUnsavedChangesGuard } from '../../lib/browserRouting';
import type { Permission, RoleCode } from '../../../../shared/constants';
import { useAction } from '../../components/toast';
import { Badge, Button, Card, CardHeader, Checkbox, ErrorState, Modal, Notice, PageHeader, Pill, Spinner, Tabs } from '../../components/ui';
import { permissionLabel } from '../../lib/format';

interface RoleRow {
  code: RoleCode;
  name: string;
  description: string;
  allLocations: boolean;
  permissions: Permission[];
  activeUsers: number;
  assignable: boolean;
}
interface RolesResponse {
  roles: RoleRow[];
  permissions: { code: Permission; group: string; description: string }[];
  lockedAdminPermissions: Permission[];
  /** The most the HOST role may hold (hosts only ever see their own unit). Older servers do not send it. */
  hostPermissionCeiling?: Permission[];
  canEdit: boolean;
}

/** Mirrors the server rule: the Auditor role may only hold view permissions and report export. */
const auditorAllowed = (p: string) => p.endsWith('.view') || p === 'reports.export';

export default function RolesPage() {
  const q = useQuery({ queryKey: ['admin', 'roles'], queryFn: () => api.get<RolesResponse>('/admin/roles') });
  const [role, setRole] = useState<RoleCode>('HQ_ADMIN');
  const [draft, setDraft] = useState<Set<Permission>>(new Set());
  const [confirm, setConfirm] = useState(false);
  /** Role the user tried to switch to while edits were unsaved. */
  const [pendingRole, setPendingRole] = useState<RoleCode | null>(null);
  const current = q.data?.roles.find((r) => r.code === role);

  useEffect(() => {
    if (current) setDraft(new Set(current.permissions));
  }, [current]);

  const groups = useMemo(() => {
    const m = new Map<string, RolesResponse['permissions']>();
    for (const p of q.data?.permissions ?? []) m.set(p.group, [...(m.get(p.group) ?? []), p]);
    return [...m.entries()];
  }, [q.data]);

  const added = current ? [...draft].filter((p) => !current.permissions.includes(p)) : [];
  const removed = current ? current.permissions.filter((p) => !draft.has(p)) : [];
  const dirty = added.length + removed.length > 0;

  // Leaving the page with unsaved edits (sidebar, notifications, #/path, sign-out, Back) asks first,
  // with the same confirmation as switching role tabs.
  const leave = useUnsavedChangesGuard(dirty);
  const keepEditing = () => {
    leave.stay();
    setPendingRole(null);
  };
  const discardChanges = () => {
    if (leave.blocked) leave.leave();
    else if (pendingRole) setRole(pendingRole);
    setPendingRole(null);
  };

  const save = useAction(() => api.put<{ added: string[]; removed: string[] }>(`/admin/roles/${role}`, { permissions: [...draft] }), {
    success: (r) => `Permissions saved (${r.added.length} added, ${r.removed.length} removed). Changes apply on the next request.`,
    invalidate: [['admin', 'roles'], ['me']],
    onSuccess: () => setConfirm(false),
  });

  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { roles, lockedAdminPermissions, canEdit } = q.data;
  const hostCeiling = q.data.hostPermissionCeiling ?? null;
  const isLocked = (p: Permission) => role === 'SYSTEM_ADMIN' && lockedAdminPermissions.includes(p);
  /** Permissions the server refuses for this role: write access for the auditor, anything beyond the ceiling for hosts. */
  const isBlocked = (p: Permission) => (role === 'AUDITOR' && !auditorAllowed(p)) || (role === 'HOST' && !!hostCeiling && !hostCeiling.includes(p));
  const blockedHeld = [...draft].filter(isBlocked);
  const blockedReason = role === 'HOST' ? 'Not available to hosts' : 'Not available to a read-only role';

  return (
    <>
      <PageHeader
        title="Roles & permissions"
        subtitle={`${serverCopy('Permissions are enforced by the server on every request.', "Permissions are checked by SecureGate's server code, running in this page, on every request.")} Site scope is applied separately: site roles never gain access to other sites, and hosts only ever see their own unit.`}
      />
      {!canEdit && <Notice tone="info" className="mb-4">You can view role permissions but not change them.</Notice>}
      <Tabs
        value={role}
        onChange={(v) => {
          if (v === role) return;
          if (dirty) setPendingRole(v);
          else setRole(v);
        }}
        tabs={roles.map((r) => ({ value: r.code, label: r.name, count: r.permissions.length }))}
      />
      {current && (
        <div className="grid gap-5 lg:grid-cols-[300px_1fr]">
          <Card className="h-fit">
            <CardHeader title={current.name} />
            <p className="text-sm text-ink-2">{current.description}</p>
            <div className="mt-4 space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-ink-3">Active users</span>
                <span className="font-medium tabular-nums">{current.activeUsers}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-ink-3">Scope</span>
                <span className="text-right font-medium">{current.code === 'HOST' ? 'Own unit only' : current.allLocations ? 'All sites' : 'Assigned sites only'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-ink-3">Permissions</span>
                <span className="font-medium tabular-nums">{draft.size}</span>
              </div>
            </div>
            {role === 'SYSTEM_ADMIN' && (
              <Notice tone="info" className="mt-4">
                Locked permissions (<Lock className="inline size-3" aria-hidden />) cannot be removed from the System Administrator, preventing lock-out.
              </Notice>
            )}
            {role === 'AUDITOR' && (
              <Notice tone="warning" className="mt-4">
                This role is read-only: only view permissions and report export can be granted.
              </Notice>
            )}
            {role === 'HOST' && (
              <Notice tone="info" className="mt-4" title="Hosts see only their own unit">
                {hostCeiling ? (
                  <>
                    The most this role can hold is {hostCeiling.map(permissionLabel).join(', ')}. Site-wide views such as who is inside, the gate register, reports and directories cannot be
                    granted to hosts.
                  </>
                ) : (
                  'Site-wide views such as who is inside, the gate register, reports and directories cannot be granted to hosts.'
                )}
              </Notice>
            )}
            {blockedHeld.length > 0 && (
              <Notice tone="warning" className="mt-4" title="Remove before saving">
                {blockedHeld.map(permissionLabel).join(', ')} {blockedHeld.length === 1 ? 'is' : 'are'} not applied to this role and cannot be saved for it.
              </Notice>
            )}
            {canEdit && (
              <div className="mt-5 flex flex-col gap-2">
                <Button variant="primary" icon={<Save className="size-4" />} disabled={!dirty || blockedHeld.length > 0} onClick={() => setConfirm(true)}>
                  Review & save
                </Button>
                <Button disabled={!dirty} onClick={() => setDraft(new Set(current.permissions))}>
                  Discard changes
                </Button>
              </div>
            )}
          </Card>
          <div className="grid gap-4 md:grid-cols-2">
            {groups.map(([group, perms]) => (
              <Card key={group}>
                <h3 className="mb-3 text-sm font-semibold text-ink">{group}</h3>
                <div className="space-y-3">
                  {perms.map((p) => (
                    <div key={p.code} className="flex items-start gap-2">
                      <div className="flex-1">
                        <Checkbox
                          label={
                            <span className="flex flex-wrap items-center gap-1.5">
                              {p.description}
                              {isLocked(p.code) && <Lock className="size-3 text-ink-3" aria-label="Locked" />}
                            </span>
                          }
                          hint={isBlocked(p.code) ? `${permissionLabel(p.code)} · ${blockedReason}` : permissionLabel(p.code)}
                          checked={draft.has(p.code)}
                          disabled={!canEdit || isLocked(p.code) || (isBlocked(p.code) && !draft.has(p.code))}
                          onChange={(v) =>
                            setDraft((d) => {
                              const next = new Set(d);
                              if (v) next.add(p.code);
                              else next.delete(p.code);
                              return next;
                            })
                          }
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}
      <Modal
        open={pendingRole !== null || leave.blocked}
        onClose={keepEditing}
        size="sm"
        title="Discard unsaved permission changes?"
        footer={
          <>
            <Button data-autofocus onClick={keepEditing}>
              Keep editing
            </Button>
            <Button variant="danger" onClick={discardChanges}>
              Discard changes
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-2">Your changes to {current?.name ?? 'this role'} have not been saved. Discarding them keeps the role’s saved permissions.</p>
      </Modal>
      <Modal
        open={confirm}
        onClose={() => setConfirm(false)}
        title={`Save permissions for ${current?.name}`}
        description="Applies to every user with this role on their next request. The change is recorded in the audit trail."
        footer={
          <>
            <Button onClick={() => setConfirm(false)}>Cancel</Button>
            <Button variant="primary" loading={save.isPending} disabled={!dirty || blockedHeld.length > 0} onClick={() => save.mutate(undefined)}>
              Save permissions
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {added.length > 0 && (
            <div>
              <div className="mb-1.5 text-xs font-semibold text-ok">Granting</div>
              <div className="flex flex-wrap gap-1">
                {added.map((p) => (
                  <Pill key={p}>
                    + {permissionLabel(p)}
                  </Pill>
                ))}
              </div>
            </div>
          )}
          {removed.length > 0 && (
            <div>
              <div className="mb-1.5 text-xs font-semibold text-bad">Removing</div>
              <div className="flex flex-wrap gap-1">
                {removed.map((p) => (
                  <Pill key={p}>
                    − {permissionLabel(p)}
                  </Pill>
                ))}
              </div>
            </div>
          )}
          {current && current.activeUsers > 0 && <Badge tone="warning">{current.activeUsers} active users affected</Badge>}
        </div>
      </Modal>
    </>
  );
}
