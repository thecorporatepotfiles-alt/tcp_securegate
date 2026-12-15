import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { unitLabel } from '../../lib/format';
import { paths } from '../../lib/paths';
import { PassCard, PassPrintStyle } from '../visitors/PassCard';
import { Badge, Button, ButtonLink, ErrorState, Modal, Spinner } from '../ui';

/** GET /api/visits/:id/pass */
export interface PassData {
  passNumber: string;
  status: 'ACTIVE' | 'USED' | 'EXPIRED' | 'REVOKED' | string;
  validFrom: string | null;
  validUntil: string | null;
  visitReference: string;
  visitorName: string;
  visitorCompany: string | null;
  hostName: string | null;
  locationName: string | null;
  destination: string | null;
  token: string;
  qrSvg: string;
}

const PASS_STATE: Record<string, { label: string; tone: 'success' | 'neutral' | 'danger' }> = {
  ACTIVE: { label: 'Active', tone: 'success' },
  USED: { label: 'Used', tone: 'neutral' },
  EXPIRED: { label: 'Expired', tone: 'neutral' },
  REVOKED: { label: 'Cancelled', tone: 'danger' },
};

/** The visitor's QR pass, ready to share as a saved image (or printed, in the standard edition). */
export function VisitPassView({ visitId, unit }: { visitId: number; unit?: { code: string; occupantName: string | null } | null }) {
  const pass = useQuery({ queryKey: ['visits', 'pass', visitId], queryFn: () => api.get<PassData>(`/visits/${visitId}/pass`), retry: false });
  if (pass.isLoading) return <Spinner label="Loading the pass…" />;
  if (pass.isError || !pass.data) return <ErrorState error={pass.error} onRetry={() => pass.refetch()} />;
  const p = pass.data;
  const state = PASS_STATE[p.status] ?? { label: p.status, tone: 'neutral' as const };
  return (
    <>
      <PassPrintStyle />
      <PassCard
        kind="Visitor pass"
        title={p.visitorName}
        reference={p.passNumber}
        qrSvg={p.qrSvg}
        token={p.token}
        status={<Badge tone={state.tone}>{state.label}</Badge>}
        validFrom={p.validFrom}
        validUntil={p.validUntil}
        lines={[
          { label: 'Visiting', value: unit ? unitLabel(unit.code, unit.occupantName) : p.destination },
          { label: 'Host', value: p.hostName },
          { label: 'Site', value: p.locationName },
          { label: 'Visit ref', value: p.visitReference },
        ]}
      />
    </>
  );
}

export function VisitPassDialog({
  visitId,
  visitorName,
  unit,
  onClose,
}: {
  visitId: number | null;
  visitorName?: string;
  unit?: { code: string; occupantName: string | null } | null;
  onClose: () => void;
}) {
  return (
    <Modal
      open={visitId !== null}
      onClose={onClose}
      title={visitorName ? `Pass for ${visitorName}` : 'Visitor pass'}
      description="Share the saved QR image with your guest. The guard scans it at the gate and records the entry."
      footer={
        visitId !== null ? (
          <>
            <ButtonLink to={paths.visit(visitId)}>Visit details</ButtonLink>
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          </>
        ) : undefined
      }
    >
      {visitId !== null && <VisitPassView visitId={visitId} unit={unit} />}
      {visitId !== null && (
        <p className="no-print mt-3 text-center text-xs text-ink-3">
          Plans changed? Cancel the visit from <Link className="font-medium text-forest-700 underline" to={paths.visit(visitId)}>its details</Link>; the pass stops working at once.
        </p>
      )}
    </Modal>
  );
}
