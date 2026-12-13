/**
 * ChatGPT prompt for Before | After → one transformation poster collage.
 * Dynamically embeds user Before/After weights, weight change, and duration when available.
 */

function formatPromptWeight(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 1 || num > 500) return null;
  return Number(num.toFixed(1)).toString();
}

function cleanDurationText(durationText) {
  const durRaw = String(durationText || '').trim();
  return durRaw && durRaw !== '—' && durRaw !== '-' ? durRaw : '';
}

function cleanMemberName(memberName) {
  return String(memberName || '').replace(/\s+/g, ' ').trim();
}

function buildPosterDetails({
  beforeWeightKg,
  afterWeightKg,
  durationText,
  memberName,
  userName,
} = {}) {
  const nameLabel = cleanMemberName(memberName ?? userName);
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

  return { nameLabel, beforeLabel, afterLabel, duration, changeKind, diffLabel };
}

function buildSuppliedDetailsBlock({
  nameLabel,
  beforeLabel,
  afterLabel,
  duration,
  changeKind,
  diffLabel,
}) {
  const lines = [];
  if (nameLabel) lines.push(`- Name: ${nameLabel}`);
  if (beforeLabel) lines.push(`- Before weight: ${beforeLabel} kg`);
  if (afterLabel) lines.push(`- After weight: ${afterLabel} kg`);
  if (changeKind === 'loss' && diffLabel) lines.push(`- Total reduced: ${diffLabel} kg`);
  else if (changeKind === 'gain' && diffLabel) lines.push(`- Total gained: ${diffLabel} kg`);
  if (duration) lines.push(`- Duration: in ${duration}`);

  if (lines.length === 0) return '';
  return `\n**SUPPLIED DETAILS (USE EXACTLY):**\n${lines.join('\n')}\n`;
}

function buildBottomSectionLines({ duration, changeKind, diffLabel }) {
  const lines = ['Create an attractive dark and light green curved wave background design at the bottom.', '', 'Display:'];
  if (changeKind === 'loss' && diffLabel) {
    lines.push('- Large bold white text: "Reduced"');
    lines.push(`- Highlight the total weight loss in large bold yellow typography: "${diffLabel} kg" (with small yellow accent burst marks above it).`);
    lines.push('- Add a curved yellow arrow below "Reduced" pointing right towards the weight-loss number.');
  } else if (changeKind === 'gain' && diffLabel) {
    lines.push('- Large bold white text: "Gained"');
    lines.push(`- Highlight the total weight gain in large bold yellow typography: "${diffLabel} kg" (with small yellow accent burst marks above it).`);
    lines.push('- Add a curved yellow arrow below "Gained" pointing right towards the weight-gain number.');
  } else {
    lines.push('- Clean transformation headline without inventing a weight-change number.');
  }

  if (duration) {
    lines.push('- Add a thin vertical white divider line to the right of the weight-change number.');
    lines.push(`- Next to the divider, add a white calendar-with-clock icon above the total transformation duration: "in ${duration}" ("in" in white, "${duration}" in bold yellow).`);
  } else {
    lines.push('- Omit the calendar icon and duration text (no duration supplied).');
  }
  return lines.join('\n');
}

/**
 * Build a user-specific ChatGPT collage prompt from member name, Before weight, After weight, and duration.
 * @param {{ memberName?: string|null, userName?: string|null, beforeWeightKg?: number|string|null, afterWeightKg?: number|string|null, durationText?: string|null }} [details]
 */
export function buildCollageChatGptPrompt(details = {}) {
  const parsed = buildPosterDetails(details);
  const { nameLabel, beforeLabel, afterLabel } = parsed;
  const suppliedBlock = buildSuppliedDetailsBlock(parsed);
  const nameLine = nameLabel
    ? `- At the top center above the 2 panels, display the person's name in bold, clean dark typography: "${nameLabel}" (with tight top spacing, no wasted white space; do not copy placeholder text like "Your Name").`
    : '- Keep the top margin compact above the 2 panels with no wasted white space and do not invent or display any placeholder name (such as "Your Name").';
  const beforeWeightLine = beforeLabel
    ? `- Add a dark blue rounded weight pill at the bottom displaying the starting weight: "${beforeLabel} kg".`
    : '- Omit the bottom starting weight label (no starting weight supplied).';
  const afterWeightLine = afterLabel
    ? `- Add a pink rounded weight pill at the bottom displaying the final weight: "${afterLabel} kg".`
    : '- Omit the bottom final weight label (no final weight supplied).';
  const bottomSection = buildBottomSectionLines(parsed);

  return `Create a premium, photorealistic FITNESS AND WEIGHT LOSS TRANSFORMATION POSTER using the user's uploaded photographs as reference images (upload order: 1) BEFORE, 2) AFTER).
${suppliedBlock}
**DESIGN STYLE:**
Recreate the visual layout and design style of a professional weight-loss transformation advertisement.

**LAYOUT:**
Create a vertical 2-panel photo collage that fills the frame cleanly with minimal outer white space.
${nameLine}

1. LEFT PANEL – BEFORE
- Use the user's uploaded BEFORE photograph (after mandatory straighten below).
- Add a rounded dark blue header at the top with the text "BEFORE".
${beforeWeightLine}

2. RIGHT PANEL – AFTER
- Use the user's uploaded AFTER photograph (after mandatory straighten below).
- Add a rounded pink/magenta header at the top with the text "AFTER".
${afterWeightLine}

**BOTTOM INFORMATION SECTION:**
${bottomSection}

**DISCLAIMER FOOTER (AT THE VERY BOTTOM):**
- Below the green bottom section, add a full-width dark green rounded pill/bar disclaimer box with a thin white border.
- On the left side inside the bar, display a yellow warning triangle icon followed by bold yellow uppercase text: "DISCLAIMER", separated by a thin vertical white divider line.
- To the right of the divider, left-align this exact two-line disclaimer text in crisp, readable white font:
  "The views and results expressed are those of the individuals and reflect their personal experiences."
  "Results may vary from person to person, and similar results are not guaranteed."

**VISUAL DESIGN:**
- Professional health and fitness advertisement.
- White and light green clean background, with subtle green leaf accents in the top corners and an attractive green gradient curved wave at the bottom.
- Two equally sized vertical photo panels.
- Rounded corners with white borders and subtle shadows.
- Bold, modern sans-serif typography.
- Dark blue and pink panel headers and bottom weight pills.
- Large, highly readable weight numbers.
- Clean, premium social-media marketing poster.
- High-resolution, sharp, realistic photography.
- Maintain consistent spacing and alignment.

**MANDATORY — STRAIGHTEN EVERY UPLOADED PHOTO (BEFORE AND AFTER):**
- Users often upload phone photos that are tilted / crooked. Do NOT place a tilted photo into either panel as-is.
- For BOTH the BEFORE panel and the AFTER panel, you MUST deskew / rotate / crop the full image first so the final panel shows a perfectly upright view.
- Person must stand straight (spine upright, not leaning with the camera tilt).
- Background must also be straight: wardrobe doors, wall edges, door frames, floor lines, and any vertical lines must be parallel to the panel edges (true vertical / true horizontal — zero remaining slant).
- Apply this straighten step independently to each uploaded photo (especially AFTER if it is tilted).
- Reject a tilted result: if wardrobe lines still lean inside the AFTER (or BEFORE) frame, straighten again before finishing.
- Only after both photos are fully straightened, place them into the 2 panels.

**IMPORTANT PHOTO INSTRUCTIONS:**
- Use the exact uploaded photographs as the source (same person, same clothes, same scene) — only orientation/crop straighten is allowed.
- Preserve the person's original face, identity, hairstyle and natural appearance.
- Keep the face as the clear focus of each panel (sharp, centered, and recognizable).
- While straightening: do NOT alter or regenerate the face — keep the same facial features, expression, skin tone, age, and likeness.
- Do not replace the person with an AI-generated person.
- Do not artificially change body shape, facial features or skin tone.
- Preserve the original clothing and photographic details.
- Fit each straightened photo naturally inside its panel without stretching or warping the face.
- Do not create additional people.
- Do not invent missing transformation results.

**TEXT ACCURACY:**
Use the exact name, labels, weights, duration, and disclaimer text supplied above.
Include the "DISCLAIMER" heading and both disclaimer sentences word-for-word without changing or omitting any word.
Do not invent or modify any numbers.
Keep all text readable and correctly spelled.

**FINAL OUTPUT:**
A visually stunning, professional Before–After transformation poster with BOTH photo panels fully straightened (person + background upright), closely matching the supplied design reference.`;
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
