import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn() }));

vi.mock('../../../api/client', async (io) => ({
  ...(await io<typeof import('../../../api/client')>()),
  apiFetch: mocks.apiFetch,
}));

import { MachineEditPanel, attributeValue, factChange } from '../MachineEditPanel';
import { ApiError } from '../../../api/client';
import { machine } from './fixtures';

const template = { ...machine('p1').definition, address: 'SN-1', attributes: { model: 'X1' } };

beforeEach(() => {
  mocks.apiFetch.mockReset();
});

describe('MachineEditPanel', () => {
  it('changes a machine in place, keeping its id, recipes and timings', async () => {
    mocks.apiFetch.mockResolvedValue({});
    const onDone = vi.fn();
    render(<MachineEditPanel siteId="shop" fleetId="printers" machine={template} onClose={vi.fn()} onDone={onDone} />);
    expect(screen.queryByLabelText(/^Machine/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: 'SN-7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add attribute' }));
    fireEvent.change(screen.getByLabelText('Attribute 2 name'), { target: { value: 'bay' } });
    fireEvent.change(screen.getByLabelText('Attribute 2 value'), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('p1'));
    const [path, init] = mocks.apiFetch.mock.calls[0];
    expect(path).toBe('/machines/lines/shop/printers/machines/p1');
    expect(JSON.parse(init.body).machine).toMatchObject({ machineId: 'p1', recipes: { 'print-file': ['1'] }, address: 'SN-7', attributes: { model: 'X1', bay: 4 } });
    expect(screen.getByTestId('machine-outcome')).toHaveTextContent('p1 saved');
  });

  it('takes a machine out of service and says when the registry refused', async () => {
    mocks.apiFetch.mockRejectedValue(new ApiError('someone changed it first', 409, {}));
    render(<MachineEditPanel siteId="shop" fleetId="printers" machine={{ ...template, machineId: 'p1' }} onClose={vi.fn()} onDone={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/^Service/), { target: { value: 'out' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByTestId('machine-outcome')).toHaveTextContent('someone changed it first'));
    expect(JSON.parse(mocks.apiFetch.mock.calls[0][1].body).machine).toMatchObject({ machineId: 'p1', enabled: false, attributes: { model: 'X1' } });
  });

  it('removes only after a second confirmation', async () => {
    mocks.apiFetch.mockResolvedValue(undefined);
    const onDone = vi.fn();
    render(<MachineEditPanel siteId="shop" fleetId="printers" machine={{ ...template, machineId: 'p1' }} onClose={vi.fn()} onDone={onDone} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove this machine' }));
    expect(mocks.apiFetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(null));
    expect(mocks.apiFetch).toHaveBeenCalledWith('/machines/lines/shop/printers/machines/p1', { method: 'DELETE' });
  });

  it('moves a machine to another line and changes its attributes in place, sending only what changed', async () => {
    mocks.apiFetch.mockResolvedValue({ machine: {}, version: 3, changed: true });
    const onDone = vi.fn();
    render(<MachineEditPanel siteId="shop" fleetId="printers" machine={{ ...template, line: 'line-01' }} onClose={vi.fn()} onDone={onDone} />);
    fireEvent.change(screen.getByLabelText('Line'), { target: { value: 'line-02' } });
    fireEvent.change(screen.getByLabelText('Attribute 1 value'), { target: { value: 'X2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('p1'));
    const [path, init] = mocks.apiFetch.mock.calls[0];
    expect(path).toBe('/machines/lines/shop/printers/machines/p1');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body)).toEqual({ change: { line: 'line-02', attributes: { set: { model: 'X2' } } } });
    expect(screen.getByTestId('machine-outcome')).toHaveTextContent('Its gateway keeps running');
  });

  it('names only the facts that changed: a cleared line, a removed attribute, a new one', () => {
    const before = { ...template, line: 'line-01', attributes: { model: 'X1', bay: 2 } };
    expect(factChange(before, { line: '', description: before.description, attributes: { model: 'X1', cell: 'addon' } }))
      .toEqual({ line: null, attributes: { set: { cell: 'addon' }, remove: ['bay'] } });
    expect(factChange(before, { line: 'line-01', description: before.description, attributes: { model: 'X1', bay: 2 } })).toEqual({});
  });

  it('reads typed values as the scalars they look like', () => {
    expect([attributeValue('3'), attributeValue('true'), attributeValue(' X1 '), attributeValue('')]).toEqual([3, true, 'X1', '']);
  });
});
