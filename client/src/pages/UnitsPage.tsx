import { Building2 } from 'lucide-react';
import { Card, EmptyState, PageHeader } from '../components/ui';

/**
 * Units directory (flats, villas, offices and shops) with filters for site, block, type and status.
 *
 * PLACEHOLDER (client phase A). Phase B builds it on GET /api/units and GET /api/units/blocks.
 */
export default function UnitsPage() {
  return (
    <>
      <PageHeader eyebrow="Residents & units" title="Units" subtitle="Flats, villas, offices and shops, with their occupants, hosts, people, vehicles and staff." />
      <Card>
        <EmptyState icon={<Building2 className="size-6" />} title="The units directory is not available yet" description="Units will be listed here with their occupants and hosts." />
      </Card>
    </>
  );
}
