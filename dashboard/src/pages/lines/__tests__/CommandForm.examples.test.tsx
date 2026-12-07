import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn() }));

vi.mock('../../../api/client', async (io) => ({
  ...(await io<typeof import('../../../api/client')>()),
  apiFetch: mocks.apiFetch,
}));

import { CommandForm, type CommandExample } from '../CommandForm';
import type { LineSummaryMachine } from '../../../api/machines';

const SETPOINT = {
  type: 'object', required: ['name', 'value'],
  properties: { name: { type: 'string', title: 'Name' }, value: { type: 'number', title: 'Value' } },
};

const machine: LineSummaryMachine = {
  machineId: 'm1', process: 'press', role: 'press-line', address: null, addressing: 'declared', rowOps: ['setpoint'],
  commandOps: ['stop', 'cancel', 'setpoint'], opArgs: { setpoint: SETPOINT },
};

const EXAMPLES: CommandExample[] = [
  { op: 'stop', args: {} },
  { op: 'cancel', args: { jobId: 'J-4' } },
  { op: 'setpoint', args: { name: 'platen-temp', value: 180 } },
];
const PATH = '/api/machines/lines/acme/l1/machines/m1/commands';

function renderForm() {
  return render(
    <MemoryRouter>
      <CommandForm siteId="acme" lineId="l1" machine={machine} examples={EXAMPLES} requestPath={PATH} />
    </MemoryRouter>,
  );
}

const request = () => screen.getByTestId('command-request').textContent ?? '';

beforeEach(() => {
  mocks.apiFetch.mockReset();
  mocks.apiFetch.mockResolvedValue({ rowId: 'row-9' });
});

describe('CommandForm examples', () => {
  it('offers one pill per example, and a pill fills the op and its args', () => {
    renderForm();
    const pills = screen.getByRole('group', { name: 'Example commands' });
    expect(within(pills).getAllByRole('button').map((b) => b.textContent)).toEqual(['stop', 'cancel', 'setpoint']);
    fireEvent.click(within(pills).getByRole('button', { name: 'cancel' }));
    expect(within(pills).getByRole('button', { name: 'cancel' })).toHaveAttribute('aria-pressed', 'true');
    expect((screen.getByLabelText(/^Op/) as HTMLSelectElement).value).toBe('cancel');
    expect(JSON.parse((screen.getByLabelText('Args') as HTMLTextAreaElement).value)).toEqual({ jobId: 'J-4' });
  });

  it('fills an op\'s declared fields from its example', () => {
    renderForm();
    fireEvent.click(screen.getByRole('button', { name: 'setpoint' }));
    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe('platen-temp');
    expect((screen.getByLabelText(/^Value/) as HTMLInputElement).value).toBe('180');
  });

  it('says what a protocol command does once it is picked', () => {
    renderForm();
    expect(screen.queryByTestId('command-about')).not.toBeInTheDocument();
    const pills = screen.getByRole('group', { name: 'Example commands' });
    fireEvent.click(within(pills).getByRole('button', { name: 'stop' }));
    expect(screen.getByTestId('command-about')).toHaveTextContent('Finish the current unit, then take no more. The queue is kept.');
    fireEvent.click(within(pills).getByRole('button', { name: 'setpoint' }));
    expect(screen.queryByTestId('command-about')).not.toBeInTheDocument();
  });

  it('shows the same request over HTTP, following the args as they change', () => {
    renderForm();
    fireEvent.click(screen.getByRole('button', { name: 'cancel' }));
    expect(request()).toContain(`POST ${PATH}`);
    expect(JSON.parse(request().split('\n').slice(1).join('\n'))).toEqual({ op: 'cancel', args: { jobId: 'J-4' } });
    fireEvent.change(screen.getByLabelText('Args'), { target: { value: '{"jobId":"J-5"}' } });
    expect(request()).toContain('"jobId": "J-5"');
  });

  it('sends what the example filled', async () => {
    renderForm();
    fireEvent.click(screen.getByRole('button', { name: 'cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(mocks.apiFetch).toHaveBeenCalledTimes(1));
    expect(JSON.parse(mocks.apiFetch.mock.calls[0][1].body)).toEqual({ op: 'cancel', args: { jobId: 'J-4' } });
  });
});
