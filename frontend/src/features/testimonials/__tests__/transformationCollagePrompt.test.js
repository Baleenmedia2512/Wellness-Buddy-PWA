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
  it('builds the 2-panel transformation poster prompt matching the sample disclaimer bar without copying sample name text', () => {
    assert.equal(typeof COLLAGE_CHATGPT_PROMPT, 'string');
    assert.match(COLLAGE_CHATGPT_PROMPT, /BEFORE/);
    assert.match(COLLAGE_CHATGPT_PROMPT, /AFTER/);
    assert.doesNotMatch(COLLAGE_CHATGPT_PROMPT, /RIGHT PANEL – NOW/);
    assert.doesNotMatch(COLLAGE_CHATGPT_PROMPT, /Before–After–Now/);
    assert.match(COLLAGE_CHATGPT_PROMPT, /vertical 2-panel photo collage/i);
    assert.match(COLLAGE_CHATGPT_PROMPT, /do not invent or display any placeholder name/i);
    assert.match(COLLAGE_CHATGPT_PROMPT, /Preserve the person's original face, identity/i);
    assert.match(COLLAGE_CHATGPT_PROMPT, /MANDATORY — STRAIGHTEN EVERY UPLOADED PHOTO/i);
    assert.match(COLLAGE_CHATGPT_PROMPT, /Do NOT place a tilted photo into either panel as-is/i);
    assert.match(COLLAGE_CHATGPT_PROMPT, /Background must also be straight/i);
    assert.match(COLLAGE_CHATGPT_PROMPT, /especially AFTER if it is tilted/i);
    assert.match(COLLAGE_CHATGPT_PROMPT, /do NOT alter or regenerate the face/i);
    assert.match(COLLAGE_CHATGPT_PROMPT, /Keep the face as the clear focus/i);
    assert.match(COLLAGE_CHATGPT_PROMPT, /BOTH photo panels fully straightened/i);
    assert.match(COLLAGE_CHATGPT_PROMPT, /Do not invent or modify any numbers/i);
    assert.match(COLLAGE_CHATGPT_PROMPT, /DISCLAIMER/);
    assert.match(COLLAGE_CHATGPT_PROMPT, /dark green rounded pill\/bar disclaimer box/i);
    assert.match(COLLAGE_CHATGPT_PROMPT, /yellow warning triangle icon/i);
    assert.match(COLLAGE_CHATGPT_PROMPT, /thin vertical white divider line/i);
    assert.match(COLLAGE_CHATGPT_PROMPT, /left-align this exact two-line disclaimer text in crisp, readable white font/i);
    assert.doesNotMatch(COLLAGE_CHATGPT_PROMPT, /#FFF2A6|#E52525/);
    assert.match(COLLAGE_CHATGPT_PROMPT, /The views and results expressed are those of the individuals and reflect their personal experiences\./);
    assert.match(COLLAGE_CHATGPT_PROMPT, /Results may vary from person to person, and similar results are not guaranteed\./);
    assert.doesNotMatch(COLLAGE_CHATGPT_PROMPT, /The views expressed are those of individuals\./);
    assert.doesNotMatch(COLLAGE_CHATGPT_PROMPT, /These products are not intended to diagnose/);
  });

  it('omits out-of-range weights from the prompt', () => {
    const prompt = buildCollageChatGptPrompt({
      beforeWeightKg: 550,
      afterWeightKg: 0,
      durationText: '2 months',
    });
    assert.doesNotMatch(prompt, /550 kg/);
    assert.match(prompt, /Omit the bottom starting weight label/);
    assert.match(prompt, /Omit the bottom final weight label/);
  });

  it('builds a dynamic prompt with user name, before weight, after weight, loss, and duration without now section', () => {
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
    assert.doesNotMatch(prompt, /Now weight:/);
    assert.doesNotMatch(prompt, /71\.5 kg/);
    assert.match(prompt, /Total reduced: 13 kg/);
    assert.match(prompt, /Duration: in 4 months/);
    assert.match(prompt, /starting weight: "86 kg"/);
    assert.match(prompt, /final weight: "73 kg"/);
    assert.match(prompt, /Large bold white text: "Reduced"/);
    assert.match(prompt, /large bold yellow typography: "13 kg"/);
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
    assert.match(prompt, /Large bold white text: "Gained"/);
    assert.match(prompt, /large bold yellow typography: "7\.5 kg"/);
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
