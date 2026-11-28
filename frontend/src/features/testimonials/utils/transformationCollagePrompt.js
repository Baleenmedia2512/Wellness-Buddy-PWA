/**
 * ChatGPT prompt for Before | After | Now → one transformation poster collage.
 * Dynamically embeds user Before/After weights, weight change, and duration when available.
 */

function formatPromptWeight(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Number(num.toFixed(1)).toString();
}

function cleanDurationText(durationText) {
  const durRaw = String(durationText || '').trim();
  return durRaw && durRaw !== '—' && durRaw !== '-' ? durRaw : '';
}

function buildPosterDetails({ beforeWeightKg, afterWeightKg, durationText } = {}) {
  const beforeLabel = formatPromptWeight(beforeWeightKg);
  const afterLabel = formatPromptWeight(afterWeightKg);
  const duration = cleanDurationText(durationText);

  let changeKind = null;
  let diffLabel = null;
  if (beforeLabel && afterLabel) {
    const beforeNum = Number(beforeLabel);
    const afterNum = Number(afterLabel);
    const diffNum = Math.abs(beforeNum - afterNum);
    diffLabel = Number(diffNum.toFixed(1)).toString();
    if (beforeNum > afterNum) changeKind = 'loss';
    else if (afterNum > beforeNum) changeKind = 'gain';
    else changeKind = 'same';
  }

  return { beforeLabel, afterLabel, duration, changeKind, diffLabel };
}

function buildSuppliedDetailsBlock({ beforeLabel, afterLabel, duration, changeKind, diffLabel }) {
  const lines = [];
  if (beforeLabel) lines.push(`- Before weight: ${beforeLabel} kg`);
  if (afterLabel) lines.push(`- After weight: ${afterLabel} kg`);
  if (changeKind === 'loss' && diffLabel) lines.push(`- Total reduced: ${diffLabel} kg`);
  else if (changeKind === 'gain' && diffLabel) lines.push(`- Total gained: ${diffLabel} kg`);
  if (duration) lines.push(`- Duration: in ${duration}`);

  if (lines.length === 0) return '';
  return `\n**SUPPLIED DETAILS (USE EXACTLY):**\n${lines.join('\n')}\n`;
}

function buildBottomSectionLines({ duration, changeKind, diffLabel }) {
  const lines = ['Create an attractive green and white curved background design.', '', 'Display:'];
  if (changeKind === 'loss' && diffLabel) {
    lines.push('- Large bold text: "Reduced"');
    lines.push(`- Highlight the total weight loss in large yellow typography: "${diffLabel} kg"`);
    lines.push('- Add a curved yellow arrow pointing towards the weight-loss number.');
  } else if (changeKind === 'gain' && diffLabel) {
    lines.push('- Large bold text: "Gained"');
    lines.push(`- Highlight the total weight gain in large yellow typography: "${diffLabel} kg"`);
    lines.push('- Add a curved yellow arrow pointing towards the weight-gain number.');
  } else {
    lines.push('- Clean transformation headline without inventing a weight-change number.');
  }

  if (duration) {
    lines.push('- Add a calendar icon.');
    lines.push(`- Display the total transformation duration: "in ${duration}".`);
  } else {
    lines.push('- Omit the calendar icon and duration text (no duration supplied).');
  }
  return lines.join('\n');
}

/**
 * Build a user-specific ChatGPT collage prompt from Before weight, After weight, and duration.
 * @param {{ beforeWeightKg?: number|string|null, afterWeightKg?: number|string|null, durationText?: string|null }} [details]
 */
export function buildCollageChatGptPrompt(details = {}) {
  const parsed = buildPosterDetails(details);
  const { beforeLabel, afterLabel } = parsed;
  const suppliedBlock = buildSuppliedDetailsBlock(parsed);
  const beforeWeightLine = beforeLabel
    ? `- Add a dark blue rounded weight label at the bottom displaying the starting weight: "${beforeLabel} kg".`
    : '- Omit the bottom starting weight label (no starting weight supplied).';
  const afterWeightLine = afterLabel
    ? `- Add a pink rounded weight label at the bottom displaying the final weight: "${afterLabel} kg".`
    : '- Omit the bottom final weight label (no final weight supplied).';
  const bottomSection = buildBottomSectionLines(parsed);

  return `Create a premium, photorealistic FITNESS AND WEIGHT LOSS TRANSFORMATION POSTER using the user's uploaded photographs as reference images (upload order: 1) BEFORE, 2) AFTER, 3) NOW).
${suppliedBlock}
**DESIGN STYLE:**
Recreate the visual layout and design style of a professional weight-loss transformation advertisement.

**LAYOUT:**
Create a vertical 3-panel photo collage.

1. LEFT PANEL – BEFORE
- Display the user's original BEFORE photograph.
- Add a rounded dark blue header at the top with the text "BEFORE".
${beforeWeightLine}

2. CENTER PANEL – AFTER
- Display the user's AFTER photograph.
- Add a rounded pink/magenta header at the top with the text "AFTER".
${afterWeightLine}

3. RIGHT PANEL – NOW
- Display the user's latest/current photograph.
- Add a rounded green header at the top with the text "NOW".

**BOTTOM INFORMATION SECTION:**
${bottomSection}

**VISUAL DESIGN:**
- Professional health and fitness advertisement.
- White, light green and dark green background.
- Three equally sized vertical photo panels.
- Rounded corners with white borders and subtle shadows.
- Bold, modern sans-serif typography.
- Dark blue, pink and green section labels.
- Large, highly readable weight numbers.
- Attractive green gradient and curved decorative shapes at the bottom.
- Clean, premium social-media marketing poster.
- High-resolution, sharp, realistic photography.
- Maintain consistent spacing and alignment.

**IMPORTANT PHOTO INSTRUCTIONS:**
- Use the exact uploaded photographs.
- Preserve the person's original face, identity, hairstyle and natural appearance.
- Do not replace the person with an AI-generated person.
- Do not artificially change body shape, facial features or skin tone.
- Preserve the original clothing and photographic details.
- Fit each photo naturally inside its panel without stretching.
- Do not create additional people.
- Do not invent missing transformation results.

**TEXT ACCURACY:**
Use the exact labels, weights, and duration supplied above.
Do not invent or modify any numbers.
Keep all text readable and correctly spelled.

**FINAL OUTPUT:**
A visually stunning, professional Before–After–Now weight-loss transformation poster, closely matching the supplied design reference.`;
}

export const COLLAGE_CHATGPT_PROMPT = buildCollageChatGptPrompt();

/** Prefills ChatGPT composer when the browser allows query deep-links. */
export function buildChatGptCollageUrl(promptOrDetails = COLLAGE_CHATGPT_PROMPT) {
  const text = typeof promptOrDetails === 'object' && promptOrDetails !== null
    ? buildCollageChatGptPrompt(promptOrDetails)
    : String(promptOrDetails || COLLAGE_CHATGPT_PROMPT).trim();
  return `https://chatgpt.com/?q=${encodeURIComponent(text)}`;
}

export async function copyTransformCollagePrompt(promptOrDetails = COLLAGE_CHATGPT_PROMPT) {
  const text = typeof promptOrDetails === 'object' && promptOrDetails !== null
    ? buildCollageChatGptPrompt(promptOrDetails)
    : String(promptOrDetails || COLLAGE_CHATGPT_PROMPT).trim();
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return true;
  }
  return false;
}

export function openChatGptCollageWindow(promptOrDetails = COLLAGE_CHATGPT_PROMPT) {
  try {
    if (typeof window !== 'undefined') {
      const win = window.open(buildChatGptCollageUrl(promptOrDetails), '_blank', 'noopener,noreferrer');
      return Boolean(win);
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Copy prompt, then open ChatGPT with the prompt in the composer when possible.
 * @returns {Promise<{ copied: boolean, opened: boolean, prompt: string }>}
 */
export async function copyAndOpenChatGptCollagePrompt(details = {}) {
  const prompt = typeof details === 'string'
    ? details
    : buildCollageChatGptPrompt(details);
  let copied = false;
  try {
    copied = await copyTransformCollagePrompt(prompt);
  } catch {
    copied = false;
  }
  const opened = openChatGptCollageWindow(prompt);
  return { copied, opened, prompt };
}
