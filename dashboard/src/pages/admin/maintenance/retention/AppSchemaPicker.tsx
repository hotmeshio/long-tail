import type { RetentionPolicy } from '../../../../api/retention';

/** The page-wide app choice: the overview, the cleanup, and new schedules all follow it. */
export function AppSchemaPicker({ policy, appId, onChange }: {
  policy: RetentionPolicy;
  appId: string;
  onChange: (appId: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <label htmlFor="retention-app" className="text-xs font-medium text-text-primary">
        App schema
      </label>
      <select
        id="retention-app"
        aria-describedby="retention-app-hint"
        value={appId}
        onChange={(e) => onChange(e.target.value)}
        className="select text-sm min-w-40"
      >
        {policy.apps.map((a) => <option key={a.schema} value={a.schema}>{a.schema}</option>)}
      </select>
      <p id="retention-app-hint" className="text-2xs text-text-tertiary">
        The figures and the cleanup below read and clean this app's tables.
      </p>
    </div>
  );
}
