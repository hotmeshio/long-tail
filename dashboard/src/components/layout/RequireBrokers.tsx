import { Navigate, Outlet } from 'react-router-dom';
import { useSettings } from '../../api/settings';

/**
 * Gates the Brokers route behind declared brokers (settings.brokers).
 * A deployment without brokers sends the visitor home, matching the nav.
 */
export function RequireBrokers({ redirectTo = '/' }: { redirectTo?: string }) {
  const { data, isLoading } = useSettings();

  if (isLoading || !data) return null;

  if (!data.brokers) return <Navigate to={redirectTo} replace />;

  return <Outlet />;
}
