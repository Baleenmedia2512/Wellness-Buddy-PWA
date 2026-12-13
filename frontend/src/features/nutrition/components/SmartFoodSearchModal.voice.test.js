/**
 * Regression: voice food logging is disabled/hidden for both Regular Food and
 * Target Nutrition (catalogMode), and must never invoke SpeechRecognition or
 * microphone permissions (Play Store / App Store review compliance).
 */
import React from 'react';
import ReactDOM from 'react-dom';
import { act } from 'react-dom/test-utils';
import SmartFoodSearchModal from './SmartFoodSearchModal';

describe('SmartFoodSearchModal voice disabled', () => {
  let container;
  let recognitionCreated;
  let getUserMedia;

  beforeEach(() => {
    recognitionCreated = 0;
    window.webkitSpeechRecognition = class {
      constructor() {
        recognitionCreated += 1;
      }
    };
    getUserMedia = jest.fn(() => Promise.resolve({ getTracks: () => [] }));
    Object.defineProperty(global.navigator, 'mediaDevices', {
      value: { getUserMedia },
      configurable: true,
    });
    global.fetch = jest.fn(() => Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ success: true, masterItems: [], myItems: [], communityItems: [] }),
    }));
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    ReactDOM.unmountComponentAtNode(container);
    container.remove();
    delete window.webkitSpeechRecognition;
    delete navigator.mediaDevices;
  });

  test.each([false, true])(
    'hides voice mic button and never initializes speech/mic when catalogMode=%s',
    async (catalogMode) => {
      await act(async () => {
        ReactDOM.render(
          <SmartFoodSearchModal
            isOpen
            onClose={() => {}}
            onSave={() => {}}
            apiBaseUrl="http://api.test"
            userId="u1"
            skipTypeSelect
            catalogMode={catalogMode}
          />,
          container,
        );
      });

      const mic = container.querySelector('button[aria-label*="voice" i], button[aria-label*="Stop voice" i]');
      expect(mic).toBeNull();
      expect(recognitionCreated).toBe(0);
      expect(getUserMedia).not.toHaveBeenCalled();
    },
  );
});
