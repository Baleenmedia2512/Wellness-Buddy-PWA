/**
 * @jest-environment jsdom
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import ReportAccessBanner from './ReportAccessBanner';

function renderBanner(props) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<ReportAccessBanner {...props} />);
  });
  return {
    container,
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('ReportAccessBanner', () => {
  afterEach(() => {
    window.localStorage.removeItem('ff.go-premium');
  });

  it('offers one free trial before it has started', () => {
    const view = renderBanner({ access: 'none', onStartTrial: () => {} });
    const button = view.container.querySelector('button[aria-label="Start free trial"]');
    expect(button).not.toBeNull();
    expect(button.textContent).toMatch(/Start free trial/);
    expect(view.container.textContent).toMatch(/14 days/);
    view.unmount();
  });

  it('accepts a shorter trial length for Events host tools', () => {
    const view = renderBanner({
      access: 'none',
      trialLengthDays: 7,
      onStartTrial: () => {},
    });
    expect(view.container.textContent).toMatch(/7 days/);
    expect(view.container.textContent).not.toMatch(/14 days/);
    view.unmount();
  });

  it('shows the days left during the trial', () => {
    const view = renderBanner({ access: 'trial', daysLeft: 14 });
    expect(view.container.textContent).toMatch(/14 days left/);
    expect(view.container.querySelector('button[aria-label="Go Premium"]')).toBeNull();
    view.unmount();
  });

  it('shows a Free trial ends button instead of payment when checkout is disabled', () => {
    window.localStorage.setItem('ff.go-premium', 'false');
    let left = false;
    const view = renderBanner({
      centered: true,
      featureName: 'Reports',
      access: 'ended',
      userId: '42',
      onLeave: () => { left = true; },
      onPremiumCheck: async () => false,
    });
    const button = view.container.querySelector('button[aria-label="Free trial ends"]');
    expect(button).not.toBeNull();
    expect(button.textContent).toMatch(/Free trial ends/);
    expect(document.body.textContent).not.toMatch(/Pay Now|Premium plan|Please recharge/);
    act(() => {
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(left).toBe(true);
    view.unmount();
  });

  it('shows compact Free trial ends banner when not centered and checkout is disabled', () => {
    window.localStorage.setItem('ff.go-premium', 'false');
    const view = renderBanner({
      centered: false,
      access: 'ended',
      userId: '42',
    });
    const button = view.container.querySelector('button[aria-label="Free trial ends"]');
    expect(button).not.toBeNull();
    expect(view.container.textContent).toMatch(/free trial has ended/i);
    view.unmount();
  });

  it('opens the payment page after the trial ends when checkout is enabled', () => {
    window.localStorage.setItem('ff.go-premium', 'true');
    try {
      const view = renderBanner({ access: 'ended', userId: '42', onPremiumCheck: async () => false });
      expect(document.body.textContent).toMatch(/Premium plan/);
      expect(document.body.textContent).not.toMatch(/Please recharge/);
      expect(view.container.querySelector('button[aria-label="Recharge Premium"]')).toBeNull();
      view.unmount();
    } finally {
      window.localStorage.removeItem('ff.go-premium');
    }
  });

  it('asks to fill Community Position and opens profile', () => {
    const view = renderBanner({
      centered: true,
      access: 'none',
      featureName: 'Reports',
      error: 'Fill Community Position on your profile.',
    });
    expect(view.container.textContent).toMatch(/Fill Community Position on your profile/);
    expect(view.container.textContent).toMatch(/Community Position/);
    const button = view.container.querySelector('button[aria-label="Fill Community Position"]');
    expect(button).not.toBeNull();
    expect(button.textContent).toMatch(/Fill Community Position/);
    expect(view.container.querySelector('button[aria-label="Try again"]')).toBeNull();
    view.unmount();
  });

  it('shows nothing for a paid member', () => {
    const view = renderBanner({ access: 'premium' });
    expect(view.container.textContent).toBe('');
    view.unmount();
  });
});
