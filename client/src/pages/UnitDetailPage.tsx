import { useParams } from 'react-router-dom';
import { Building2 } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { paths } from '../lib/paths';
import { Card, EmptyState, PageHeader } from '../components/ui';

/**
 * One unit: people, hosts, vehicles, staff serving it, recent visits and deliveries.
 * Staff with units.view open any unit at their sites; a host account opens only its own unit.
 *
 * PLACEHOLDER (client phase A). Phase B builds it on GET /api/units/:id.
 */
export default function UnitDetailPage() {
  const { id } = useParams();
  const { can } = useAuth();
  return (
    <>
      <PageHeader back={can('units.view') ? { to: paths.units, label: 'Units' } : { to: paths.home, label: 'My home' }} eyebrow="Unit" title={`Unit #${id ?? ''}`} />
      <Card>
        <EmptyState icon={<Building2 className="size-6" />} title="Unit details are not available yet" description="People, hosts, vehicles, staff and recent visits and deliveries of this unit will appear here." />
      </Card>
    </>
  );
}
