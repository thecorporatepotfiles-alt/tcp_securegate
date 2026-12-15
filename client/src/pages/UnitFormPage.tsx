import { useParams } from 'react-router-dom';
import { Building2 } from 'lucide-react';
import { paths } from '../lib/paths';
import { Card, EmptyState, PageHeader } from '../components/ui';

/**
 * Add or edit a unit (site managers and the management office: units.manage).
 * Routes: /units/new and /units/:id/edit.
 *
 * PLACEHOLDER (client phase A). Phase B builds it on POST /api/units and PATCH /api/units/:id.
 */
export default function UnitFormPage() {
  const { id } = useParams();
  return (
    <>
      <PageHeader back={id ? { to: paths.unit(id), label: 'Back to unit' } : { to: paths.units, label: 'Units' }} title={id ? 'Edit unit' : 'Add unit'} />
      <Card>
        <EmptyState icon={<Building2 className="size-6" />} title="Unit editing is not available yet" description="Site managers will add and edit flats, villas, offices and shops here." />
      </Card>
    </>
  );
}
