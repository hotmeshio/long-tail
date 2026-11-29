import { useCallback, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  useRetentionEvents,
  useRetentionOverview,
  useRetentionPolicy,
  type RetentionSchedule,
  type RetentionSession,
} from '../../../../api/retention';
import { Modal } from '../../../../components/common/modal/Modal';
import { useShellPanelOptional } from '../../../../hooks/useShellPanel';
import { AppSchemaPicker } from './AppSchemaPicker';
import { CleanupWizard } from './cleanup/CleanupWizard';
import { HistorySection } from './history/HistorySection';
import { SessionDetails } from './history/SessionDetails';
import { OverviewStrip } from './OverviewStrip';
import { ScheduleDialog, type ScheduleDialogTarget } from './schedules/ScheduleDialog';
import { SchedulesSection } from './schedules/SchedulesSection';
import { useRetentionSection } from './sections';

const PANEL_KEY = 'retention-session';
const APP_PARAM = 'app';
const PANEL_WIDTH = 460;

/** The retention page: overview always in view, then cleanup, history, and schedules. */
export function RetentionHub() {
  const policyQuery = useRetentionPolicy();
  const policy = policyQuery.data;
  // The app rides the URL (?app=durable) so links land on the exact view.
  const [searchParams, setSearchParams] = useSearchParams();
  const setParam = useCallback((key: string, value: string) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set(key, value);
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  const appParam = searchParams.get(APP_PARAM);
  const appId = policy
    ? (policy.apps.some((a) => a.schema === appParam) ? appParam : policy.defaultAppId)
    : null;
  const setAppId = useCallback((app: string) => setParam(APP_PARAM, app), [setParam]);
  const overview = useRetentionOverview(appId);
  useRetentionEvents();

  const [section, setSection] = useRetentionSection();

  const [scheduleTarget, setScheduleTarget] = useState<ScheduleDialogTarget | null>(null);
  const [modalSessionId, setModalSessionId] = useState<string | null>(null);
  const shell = useShellPanelOptional();

  const scheduleSession = useCallback((session: RetentionSession) => setScheduleTarget({ kind: 'create', session }), []);
  const editSchedule = useCallback((schedule: RetentionSchedule) => setScheduleTarget({ kind: 'edit', schedule }), []);

  const openSession = useCallback((sessionId: string) => {
    if (!shell) {
      setModalSessionId(sessionId);
      return;
    }
    shell.setPanel(
      <SessionDetails sessionId={sessionId} onClose={() => shell.closePanel(PANEL_KEY)} onSchedule={scheduleSession} />,
      { key: PANEL_KEY, width: PANEL_WIDTH },
    );
  }, [shell, scheduleSession]);

  if (policyQuery.isLoading) return <p className="text-sm text-text-tertiary">Loading retention policy…</p>;
  if (policyQuery.error || !policy) {
    return (
      <p role="alert" className="text-sm text-status-error">
        {policyQuery.error instanceof Error ? policyQuery.error.message : 'Retention policy is unavailable.'}
      </p>
    );
  }

  const active = overview.data?.active ?? null;

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        {appId && <AppSchemaPicker policy={policy} appId={appId} onChange={setAppId} />}
        <OverviewStrip data={overview.data} policy={policy} onOpenActive={() => setSection('cleanup')} />
      </div>

      <div hidden={section !== 'cleanup'}>
        {appId && (
          <CleanupWizard policy={policy} appId={appId} active={active} onSchedule={scheduleSession} />
        )}
      </div>
      {section === 'history' && <HistorySection onOpenSession={openSession} onSchedule={scheduleSession} />}
      {section === 'schedules' && (
        <SchedulesSection policy={policy} onEdit={editSchedule} onOpenSession={openSession} onRunStarted={() => setSection('cleanup')} />
      )}

      {scheduleTarget && (
        <ScheduleDialog
          target={scheduleTarget}
          policy={policy}
          onClose={() => setScheduleTarget(null)}
          onSaved={() => setSection('schedules')}
        />
      )}
      {modalSessionId && (
        <Modal open onClose={() => setModalSessionId(null)} title="Session" maxWidth="max-w-2xl">
          <SessionDetails sessionId={modalSessionId} onClose={() => setModalSessionId(null)} onSchedule={scheduleSession} />
        </Modal>
      )}
    </div>
  );
}
