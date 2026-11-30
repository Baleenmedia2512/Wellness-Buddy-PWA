/**
 * Run: node --test frontend/src/features/testimonials/__tests__/transformationCollagePrompt.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  COLLAGE_CHATGPT_PROMPT,
  buildCollageChatGptPrompt,
  buildChatGptCollageUrl,
} from '../utils/transformationCollagePrompt.js';

describe('collage ChatGPT prompt', () => {
  it('builds the 3-panel transformation poster prompt with photo/face accuracy rules', () => {
    assert.equal(typeof COLLAGE_CHATGPT_PROMPT, 'string');
    assert.match(COLLAGE_CHATGPT_PROMPT, /BEFORE/);
    assert.match(COLLAGE_CHATGPT_PROMPT, /AFTER/);
    assert.match(COLLAGE_CHATGPT_PROMPT, /NOW/);
    assert.match(COLLAGE_CHATGPT_PROMPT, /vertical 3-panel photo collage/i);
    assert.match(COLLAGE_CHATGPT_PROMPT, /Preserve the person's original face, identity/i);
    assert.match(COLLAGE_CHATGPT_PROMPT, /Do not invent or modify any numbers/i);
    assert.match(COLLAGE_CHATGPT_PROMPT, /DISCLAIMER/);
    assert.match(COLLAGE_CHATGPT_PROMPT, /The views expressed are those of individuals\./);
    assert.match(COLLAGE_CHATGPT_PROMPT, /These products are not intended to diagnose, treat or cure any disease\./);
  });

  it('omits out-of-range weights from the prompt', () => {
    const prompt = buildCollageChatGptPrompt({
      beforeWeightKg: 550,
      afterWeightKg: 0,
      nowWeightKg: -5,
      durationText: '2 months',
    });
    assert.doesNotMatch(prompt, /550 kg/);
    assert.match(prompt, /Omit the bottom starting weight label/);
    assert.match(prompt, /Omit the bottom final weight label/);
    assert.match(prompt, /Omit the bottom current weight label/);
  });

    it('builds a dynamic prompt with user name, before weight, after weight, now weight, loss, and duration', () => {
      const prompt = buildCollageChatGptPrompt({
        memberName: 'Balaji Sekar',
        beforeWeightKg: 86,
        afterWeightKg: 73,
        nowWeightKg: 71.5,
        durationText: '4 months',
      });
      assert.match(prompt, /Name: Balaji Sekar/);
      assert.match(prompt, /display the person's name in bold, clean dark typography: "Balaji Sekar"/);
      assert.match(prompt, /Before weight: 86 kg/);
      assert.match(prompt, /After weight: 73 kg/);
      assert.match(prompt, /Now weight: 71\.5 kg/);
      assert.match(prompt, /Total reduced: 13 kg/);
      assert.match(prompt, /Duration: in 4 months/);
      assert.match(prompt, /starting weight: "86 kg"/);
      assert.match(prompt, /final weight: "73 kg"/);
      assert.match(prompt, /current weight: "71\.5 kg"/);
      assert.match(prompt, /Large bold text: "Reduced"/);
      assert.match(prompt, /large yellow typography: "13 kg"/);
      assert.match(prompt, /total transformation duration: "in 4 months"/);
    });

    it('supports weight gain dynamically when after weight exceeds before weight', () => {
      const prompt = buildCollageChatGptPrompt({
        beforeWeightKg: 52.5,
        afterWeightKg: 60,
        durationText: '3 months',
      });
      assert.match(prompt, /Before weight: 52\.5 kg/);
      assert.match(prompt, /After weight: 60 kg/);
      assert.match(prompt, /Total gained: 7\.5 kg/);
      assert.match(prompt, /Large bold text: "Gained"/);
      assert.match(prompt, /large yellow typography: "7\.5 kg"/);
      assert.match(prompt, /total transformation duration: "in 3 months"/);
    });

    it('builds a ChatGPT URL with the dynamic prompt prefilled', () => {
      const url = buildChatGptCollageUrl({ beforeWeightKg: 86, afterWeightKg: 73, durationText: '4 months' });
      assert.match(url, /^https:\/\/chatgpt\.com\/\?q=/);
      assert.match(url, /86/);
      assert.match(url, /73/);
      assert.match(url, /13/);
      assert.match(url, /BEFORE/);
    });
  });
