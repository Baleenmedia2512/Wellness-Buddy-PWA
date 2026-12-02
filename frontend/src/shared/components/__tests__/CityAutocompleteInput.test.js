import React from 'react';
import { act } from 'react';
import { Simulate } from 'react-dom/test-utils';
import { createRoot } from 'react-dom/client';
import CityAutocompleteInput from '../CityAutocompleteInput';
import { searchCities } from '../../lib/citySearch';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('../../lib/citySearch', () => ({
  searchCities: jest.fn(),
}));

describe('CityAutocompleteInput', () => {
  let container;
  let root;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    jest.useRealTimers();
  });

  it('does not show Use "..." and marks typed unconfirmed text invalid when allowCustom is false', async () => {
    searchCities.mockResolvedValue([]);
    const validityEvents = [];

    function Harness() {
      const [val, setVal] = React.useState('');
      return (
        <CityAutocompleteInput
          value={val}
          onChange={setVal}
          onValidityChange={(v) => validityEvents.push(v)}
          allowCustom={false}
        />
      );
    }

    act(() => {
      root.render(<Harness />);
    });

    const input = container.querySelector('input');
    act(() => {
      Simulate.change(input, { target: { value: 'coimbato' } });
    });

    await act(async () => {
      jest.advanceTimersByTime(350);
      await Promise.resolve();
    });

    expect(container.textContent).not.toContain('Use “coimbato”');
    expect(container.textContent).toContain('No matching cities found');
    expect(validityEvents[validityEvents.length - 1]).toBe(false);

    // Clicking outside closes the dropdown and shows the inline selection prompt.
    act(() => {
      document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(container.textContent).toContain('Please select a city from the suggestions.');
  });

  it('marks selection valid when picking a suggested city or clearing', async () => {
    searchCities.mockResolvedValue([
      { name: 'Coimbatore', subtitle: 'Tamil Nadu, India' },
    ]);
    const validityEvents = [];
    const changes = [];

    function Harness() {
      const [val, setVal] = React.useState('');
      return (
        <CityAutocompleteInput
          value={val}
          onChange={(next) => {
            changes.push(next);
            setVal(next);
          }}
          onValidityChange={(v) => validityEvents.push(v)}
          allowCustom={false}
        />
      );
    }

    act(() => {
      root.render(<Harness />);
    });

    const input = container.querySelector('input');
    act(() => {
      Simulate.change(input, { target: { value: 'Coimbatore' } });
    });

    await act(async () => {
      jest.advanceTimersByTime(350);
      await Promise.resolve();
    });

    const option = container.querySelector('[role="option"]');
    expect(option).not.toBeNull();

    act(() => {
      Simulate.click(option);
    });

    expect(changes[changes.length - 1]).toBe('Coimbatore');
    expect(validityEvents[validityEvents.length - 1]).toBe(true);
    expect(container.textContent).not.toContain('Please select a city from the suggestions.');
  });

  it('keeps Use "..." available when allowCustom is true (default)', async () => {
    searchCities.mockResolvedValue([]);

    function Harness() {
      const [val, setVal] = React.useState('');
      return <CityAutocompleteInput value={val} onChange={setVal} />;
    }

    act(() => {
      root.render(<Harness />);
    });

    const input = container.querySelector('input');
    act(() => {
      Simulate.change(input, { target: { value: 'coimbato' } });
    });

    await act(async () => {
      jest.advanceTimersByTime(350);
      await Promise.resolve();
    });

    expect(container.textContent).toContain('Use “coimbato”');
  });
});
