import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn() }));

vi.mock('../../../api/client', async (io) => ({
  ...(await io<typeof import('../../../api/client')>()),
  apiFetch: mocks.apiFetch,
}));

import { MachineEditPanel, attributeValue } from '../MachineEditPanel';
import { ApiError } from '../../../api/client';
import { machine } from './fixtures';

const template = { ...machine('p1').definition, address: 'SN-1', attributes: { model: 'X1' } };

beforeEach(() => {
  mocks.apiFetch.mockReset();
});

describe('MachineEditPanel', () => {
  it('adds a machine from a template, keeping its recipes and timings, with its own attributes', async () => {
    mocks.apiFetch.mockResolvedValue({});
    const onDone = vi.fn();
    render(<MachineEditPanel siteId="shop" fleetId="printers" machine={template} isNew onClose={vi.fn()} onDone={onDone} />);
    fireEvent.change(screen.getByLabelText(/^Machine/), { target: { value: 'p7' } });
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: 'SN-7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add attribute' }));
    fireEvent.change(screen.getByLabelText('Attribute 1 name'), { target: { value: 'bay' } });
    fireEvent.change(screen.getByLabelText('Attribute 1 value'), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add machine' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('p7'));
    const [path, init] = mocks.apiFetch.mock.calls[0];
    expect(path).toBe('/machines/lines/shop/printers/machines/p7');
    expect(JSON.parse(init.body).machine).toEqual({
      machineId: 'p7', process: 'print', description: 'p7', cycleSec: 3600, recipes: { 'print-file': ['1'] }, address: 'SN-7', attributes: { bay: 4 },
    });
    expect(screen.getByTestId('machine-outcome')).toHaveTextContent('p7 joined printers');
  });

  it('takes a machine out of service and says when the registry refused', async () => {
    mocks.apiFetch.mockRejectedValue(new ApiError('someone changed it first', 409, {}));
    render(<MachineEditPanel siteId="shop" fleetId="printers" machine={{ ...template, machineId: 'p1' }} isNew={false} onClose={vi.fn()} onDone={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/^Service/), { target: { value: 'out' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByTestId('machine-outcome')).toHaveTextContent('someone changed it first'));
    expect(JSON.parse(mocks.apiFetch.mock.calls[0][1].body).machine).toMatchObject({ machineId: 'p1', enabled: false, attributes: { model: 'X1' } });
  });

  it('removes only after a second confirmation', async () => {
    mocks.apiFetch.mockResolvedValue(undefined);
    const onDone = vi.fn();
    render(<MachineEditPanel siteId="shop" fleetId="printers" machine={{ ...template, machineId: 'p1' }} isNew={false} onClose={vi.fn()} onDone={onDone} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove this machine' }));
    expect(mocks.apiFetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(null));
    expect(mocks.apiFetch).toHaveBeenCalledWith('/machines/lines/shop/printers/machines/p1', { method: 'DELETE' });
  });

  it('reads typed values as the scalars they look like', () => {
    expect([attributeValue('3'), attributeValue('true'), attributeValue(' X1 '), attributeValue('')]).toEqual([3, true, 'X1', '']);
  });
});
