/**
 * @jest-environment jsdom
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import HomePlanStatus from './HomePlanStatus';
import useReportAccess from '../../reports/hooks/useReportAccess';

jest.mock('../../reports/hooks/useReportAccess');

const idleTrial = {
  access: 'none',
  daysLeft: null,
  expiresAtDisplay: null,
};

function renderStatus() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<HomePlanStatus userId={42} />);
  });
  return {
    container,
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('HomePlanStatus', () => {
  it('shows the free trial card', () => {
    useReportAccess.mockReturnValue({
      access: 'trial',
      daysLeft: 12,
      expiresAtDisplay: '28 Nov 2026, 12:00 AM',
    });
    const view = renderStatus();
    const card = view.container.querySelector('[data-testid="home-plan-status"]');
    expect(card.textContent).toMatch(/Free Trial Active/);
    expect(card.textContent).toMatch(/Trial Active/);
    expect(card.textContent).toMatch(/12 days left/);
    expect(card.textContent).toMatch(/28 Nov 2026, 12:00 AM \(IST\)/);
    expect(useReportAccess).toHaveBeenLastCalledWith(42);
    view.unmount();
  });

  it('turns the card red when two days or fewer remain', () => {
    useReportAccess.mockReturnValue({
      access: 'trial',
      daysLeft: 2,
      expiresAtDisplay: '18 Nov 2026, 12:00 AM',
    });
    const view = renderStatus();
    const card = view.container.querySelector('[data-testid="home-plan-status"]');
    expect(card.getAttribute('data-urgent')).toBe('true');
    expect(card.textContent).toMatch(/2 days left/);
    expect(view.container.querySelector('[data-testid="home-plan-days"] p').className).toMatch(/text-red-700/);
    view.unmount();
  });

  it('renders nothing when there is no trial', () => {
    useReportAccess.mockReturnValue(idleTrial);
    const view = renderStatus();
    expect(view.container.querySelector('[data-testid="home-plan-status"]')).toBeNull();
    view.unmount();
  });
});
