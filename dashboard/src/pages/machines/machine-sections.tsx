import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Activity, FileCode, History, Radio } from 'lucide-react';
import { SegmentedTabs } from '../../components/common/layout/SegmentedTabs';

const ICON = 'w-3.5 h-3.5';

export const MACHINE_SECTIONS = [
  { key: 'now', label: 'Now', icon: <Activity className={ICON} strokeWidth={1.5} /> },
  { key: 'history', label: 'History', icon: <History className={ICON} strokeWidth={1.5} /> },
  { key: 'wire', label: 'Wire', icon: <Radio className={ICON} strokeWidth={1.5} /> },
  { key: 'definition', label: 'Definition', icon: <FileCode className={ICON} strokeWidth={1.5} /> },
] as const;

export type MachineSectionKey = (typeof MACHINE_SECTIONS)[number]['key'];

const SECTION_PARAM = 'section';
const DEFAULT_SECTION: MachineSectionKey = 'now';

const isSectionKey = (s: string | null): s is MachineSectionKey => MACHINE_SECTIONS.some((x) => x.key === s);

/** The open section, carried in the URL (?section=history) so a link lands on the exact view. */
export function useMachineSection(): [MachineSectionKey, (section: MachineSectionKey) => void] {
  const [searchParams, setSearchParams] = useSearchParams();
  const param = searchParams.get(SECTION_PARAM);
  const section = isSectionKey(param) ? param : DEFAULT_SECTION;
  const setSection = useCallback((next: MachineSectionKey) => {
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev);
      params.set(SECTION_PARAM, next);
      return params;
    }, { replace: true });
  }, [setSearchParams]);
  return [section, setSection];
}

/** The section switch for the page header. */
export function MachineSectionTabs() {
  const [section, setSection] = useMachineSection();
  return <SegmentedTabs tabs={[...MACHINE_SECTIONS]} active={section} onChange={setSection} aria-label="Machine sections" />;
}
