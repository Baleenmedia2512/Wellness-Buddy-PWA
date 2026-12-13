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
    view.unmount();
  });

  it('shows a trial-ended notice after the trial ends', () => {
    const view = renderBanner({ access: 'ended', userId: '42' });
    expect(view.container.textContent).toMatch(/Your free trial has ended/);
    expect(view.container.querySelector('button')).toBeNull();
    view.unmount();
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

  it('shows nothing when access is not a trial gate state', () => {
    const view = renderBanner({ access: 'open' });
    expect(view.container.textContent).toBe('');
    view.unmount();
  });
});
