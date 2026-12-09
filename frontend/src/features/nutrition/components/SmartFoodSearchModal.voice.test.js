/**
 * Regression: one spoken phrase through the real modal + hook must produce visible UI.
 * Speech engine and food search API are mocked.
 */
import React from 'react';
import ReactDOM from 'react-dom';
import { act } from 'react-dom/test-utils';
import SmartFoodSearchModal from './SmartFoodSearchModal';

let recognitionInstances = [];

class FakeRecognition {
  constructor() {
    recognitionInstances.push(this);
    this.continuous = false;
    this.interimResults = false;
    this.maxAlternatives = 1;
  }
  start() {
    if (this.onstart) this.onstart();
  }
  stop() {}
  abort() {}
}

function speak(text) {
  const rec = recognitionInstances[recognitionInstances.length - 1];
  rec.onresult({
    resultIndex: 0,
    results: [{ 0: { transcript: text }, isFinal: true, length: 1 }],
  });
}

function fakeFetchWithRice(url) {
  const body = String(url).includes('rice')
    ? {
      success: true,
      masterItems: [{ id: 1, name: 'White Rice', calories: 130, protein: 3, carbs: 28, fat: 0.3, servingSize: 1, servingUnit: 'cup' }],
      myItems: [],
      communityItems: [],
    }
    : { success: true, masterItems: [], myItems: [], communityItems: [] };
  return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
}

describe('SmartFoodSearchModal voice flow', () => {
  let container;

  beforeEach(() => {
    recognitionInstances = [];
    window.webkitSpeechRecognition = FakeRecognition;
    global.fetch = jest.fn(fakeFetchWithRice);
    global.requestAnimationFrame = (cb) => setTimeout(cb, 0);
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    ReactDOM.unmountComponentAtNode(container);
    container.remove();
    delete window.webkitSpeechRecognition;
  });

  async function renderAndStartMic() {
    await act(async () => {
      ReactDOM.render(
        <SmartFoodSearchModal
          isOpen
          onClose={() => {}}
          onSave={() => {}}
          apiBaseUrl="http://api.test"
          userId="u1"
          skipTypeSelect
        />,
        container,
      );
    });
    const mic = container.querySelector('button[aria-label^="Add food by voice"]');
    expect(mic).toBeTruthy();
    await act(async () => {
      mic.click();
    });
    expect(recognitionInstances.length).toBeGreaterThan(0);
  }

  async function say(text) {
    await act(async () => {
      speak(text);
      await new Promise((r) => setTimeout(r, 50));
    });
  }

  test('a matched food becomes a bubble and is added to the meal', async () => {
    await renderAndStartMic();
    await say('rice');
    expect(container.textContent).toMatch(/Voice foods/);
    expect(container.textContent).toMatch(/Added White Rice/);
  });

  test('an unknown food shows an amber chip and a toast', async () => {
    await renderAndStartMic();
    await say('dal');
    expect(container.textContent).toMatch(/not in DB/);
    expect(container.textContent).toMatch(/not in the food database/);
  });

  test('a failed search is visible', async () => {
    global.fetch = jest.fn(() => Promise.reject(new TypeError('Failed to fetch')));
    await renderAndStartMic();
    await say('rice');
    expect(container.textContent).toMatch(/Search failed/);
  });

  test('stopping mic keeps heard text and new food chip visible', async () => {
    await renderAndStartMic();
    await say('mutton chukka');
    const stopBtn = container.querySelector('button[aria-label="Stop voice input"]');
    expect(stopBtn).toBeTruthy();
    await act(async () => {
      stopBtn.click();
    });
    const input = container.querySelector('input[aria-label="Search for food"]');
    expect(input.value).toBe('mutton chukka');
    expect(container.textContent).toMatch(/Heard: “mutton chukka”/);
    expect(container.textContent).toMatch(/mutton chukka/i);
  });

  test('filler speech with no food words shows a toast', async () => {
    await renderAndStartMic();
    await say('ok');
    expect(container.textContent).toMatch(/no food name yet/);
  });
});
