import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CalendarClock, History, Sparkles } from 'lucide-react';
import { SegmentedTabs } from '../../../../components/common/layout/SegmentedTabs';

export const RETENTION_SECTIONS = [
  { key: 'cleanup', label: 'New cleanup', icon: <Sparkles className="w-3.5 h-3.5" strokeWidth={1.5} /> },
  { key: 'history', label: 'History', icon: <History className="w-3.5 h-3.5" strokeWidth={1.5} /> },
  { key: 'schedules', label: 'Schedules', icon: <CalendarClock className="w-3.5 h-3.5" strokeWidth={1.5} /> },
] as const;

export type RetentionSectionKey = (typeof RETENTION_SECTIONS)[number]['key'];

const SECTION_PARAM = 'section';

const isSectionKey = (s: string | null): s is RetentionSectionKey => RETENTION_SECTIONS.some((x) => x.key === s);

/** The open section, carried in the URL (?section=history) so links land on the exact view. */
export function useRetentionSection(): [RetentionSectionKey, (section: RetentionSectionKey) => void] {
  const [searchParams, setSearchParams] = useSearchParams();
  const param = searchParams.get(SECTION_PARAM);
  const section: RetentionSectionKey = isSectionKey(param) ? param : 'cleanup';
  const setSection = useCallback((next: RetentionSectionKey) => {
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev);
      params.set(SECTION_PARAM, next);
      return params;
    }, { replace: true });
  }, [setSearchParams]);
  return [section, setSection];
}

/** The section switch for the page header. */
export function RetentionSectionTabs() {
  const [section, setSection] = useRetentionSection();
  return <SegmentedTabs tabs={[...RETENTION_SECTIONS]} active={section} onChange={setSection} aria-label="Retention sections" />;
}
