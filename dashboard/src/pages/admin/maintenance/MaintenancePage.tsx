import { PageHeader } from '../../../components/common/layout/PageHeader';
import { RetentionHub, RetentionSectionTabs } from './retention';

/** DB maintenance for the tables that grow as work completes. Builders only (route-guarded). */
export function MaintenancePage() {
  return (
    <div>
      <PageHeader title="DB Maintenance" docsHash="#docs:dashboard.md:db-maintenance" actions={<RetentionSectionTabs />} />
      <RetentionHub />
    </div>
  );
}
