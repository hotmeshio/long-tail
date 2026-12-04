import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { IframeViewport } from '../IframeViewport';
import type { LTEscalationRecord } from '../../../api/types';

const escalation = { id: 'esc-1', status: 'pending', envelope: '{}', metadata: null } as unknown as LTEscalationRecord;

function renderViewport(src: string, fill = false) {
  return render(
    <IframeViewport src={src} escalation={escalation} schema={{ properties: {} }} onResolve={vi.fn()} onEscalate={vi.fn()} fill={fill} />,
  );
}

describe('IframeViewport src', () => {
  it('embeds https and same-origin relative addresses', () => {
    renderViewport('https://forms.example.com/a');
    expect((screen.getByTitle('HITL Viewport') as HTMLIFrameElement).getAttribute('src')).toBe('https://forms.example.com/a');
  });

  it('embeds a relative address', () => {
    renderViewport('/embedded/form.html');
    expect(screen.getByTitle('HITL Viewport').getAttribute('src')).toBe('/embedded/form.html');
  });

  it('renders no frame for a script or data address', () => {
    for (const src of ['javascript:alert(1)', 'JAVA\tSCRIPT:alert(1)', 'data:text/html,<script>alert(1)</script>']) {
      const { unmount } = renderViewport(src);
      expect(screen.queryByTitle('HITL Viewport')).toBeNull();
      expect(screen.getByText('The viewport URL is not a web address.')).toBeInTheDocument();
      unmount();
    }
  });

  it('renders no full-bleed frame for a script address', () => {
    renderViewport('javascript:alert(1)', true);
    expect(screen.queryByTitle('HITL Viewport')).toBeNull();
  });
});
