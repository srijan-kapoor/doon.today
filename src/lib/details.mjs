// The parts of an event's description that are not description. An approved lead or form entry ends with a
// line like "Organized by @group. How to join: DM to register" (see leadToEvent in ingest/lib/leads.mjs); the
// event page shows those as their own rows, and the text around them without hashtags.
import { stripHashtags } from '../../ingest/lib/utils.mjs';

const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });

/** Restore item boundaries in flattened captions without rewriting the source. */
function breakCaptionItems(text) {
  let result = '', line = '';
  for (const { segment } of graphemes.segment(text)) {
    if (/\p{Extended_Pictographic}/u.test(segment) && /\s$/.test(line) && /[\p{L}\p{N}]/u.test(line)) {
      result = result.trimEnd() + '\n\n';
      line = '';
    }
    result += segment;
    line = segment.includes('\n') ? '' : line + segment;
  }
  return result;
}

// A description saved before the ingest kept line breaks is one long block. Past this length it is split: before
// headings written in capitals ("WHAT TO EXPECT"), then into groups of whole sentences.
const BLOCK_CHARS = 500;
const GROUP_CHARS = 280;
const HEADING = /(?<=[.!?”"’)]\s)[A-Z][A-Z’'&\/-]+(?:\s[A-Z][A-Z’'&\/-]+){1,5}(?=\s(?:[A-Z][a-z’']|A\s[a-z]))/g;
const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });
// A full stop that doesn't end a sentence.
const ABBREVIATION = /(?:\b(?:Dr|Mr|Mrs|Ms|St|Rs|No|Prof|vs|approx)|\b\d{1,2})\.\s*$/i;

function breakBlock(text) {
  if (text.length <= BLOCK_CHARS || text.includes('\n')) return text;
  return text.replace(HEADING, '\n\n$&\n\n').split(/\n{2,}/).map((part) => {
    if (part.length <= BLOCK_CHARS) return part.trim();
    const groups = [''];
    for (const { segment } of sentences.segment(part)) {
      const current = groups.at(-1);
      if (current.length >= GROUP_CHARS && !ABBREVIATION.test(current)) groups.push(segment);
      else groups[groups.length - 1] = current + segment;
    }
    // A short tail reads better with the group before it.
    if (groups.length > 1 && groups.at(-1).trim().length < 80) groups.push(groups.splice(-2).join(''));
    return groups.map((group) => group.trim()).join('\n\n');
  }).join('\n\n');
}

/** A short line in capitals, shown as a heading. */
export const isHeading = (text = '') => text.length <= 60 && /[A-Z]{3}/.test(text) && !/[a-z\n.]/.test(text);

/** Add presentation breaks; never infer missing details or render source HTML. */
export function descriptionParagraphs(description = '') {
  return breakCaptionItems(String(description))
    .replace(/\r\n?/g, '\n')
    .replace(/\s+(?=(?:📏\s*Distance:|📍\s*Meetup:|⏰\s*Meeting time:|🥾\s*Trek starting point:))/gu, '\n\n')
    .replace(/\s+(?=THE PLAN\b)/g, '\n\n')
    .replace(/\s+(?=•\s)/g, '\n\n')
    .replace(/\s+(?=\d{1,2}:\d{2}(?:[–-]\d{1,2}:\d{2})?\s*[AP]M\s*[—–]\s)/g, '\n\n')
    .split(/\n\s*\n/).flatMap((text) => breakBlock(text.trim()).split('\n\n')).map((text) => text.trim()).filter(Boolean);
}

// The organizer ends at the full stop before "How to join:" or at the end, so "Dr. Rao" stays whole.
const ORGANIZER = /^Organized by (.+?)\.(?=\s+(?:How to join: |Organizer: )|\s*$)/s;
const DETAILS = /^(?:Organized by .+?\.(?=\s+(?:How to join: |Organizer: )|\s*$))?\s*(?:How to join: .+?)?\s*(?:Organizer: \S+)?$/s;

// Only an approved lead or form entry has that line, so a listing's own "Organizer: ..." paragraph is left in place.
export function splitDescription(description = '', { footer = true } = {}) {
  const paragraphs = String(description).split(/\n{2,}/);
  const last = paragraphs.at(-1)?.trim() || '';
  let organizer = '', howToJoin = '';
  if (footer && paragraphs.length && /^(Organized by |How to join: |Organizer: )/.test(last) && DETAILS.test(last)) {
    paragraphs.pop();
    organizer = last.match(ORGANIZER)?.[1]?.trim() || '';
    howToJoin = last.match(/How to join: (.+?)(?:\s+Organizer: \S+)?$/s)?.[1]?.trim() || '';
  }
  return { text: stripHashtags(paragraphs.join('\n\n')), organizer, howToJoin };
}
