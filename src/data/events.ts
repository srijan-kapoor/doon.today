import type { EventRecord } from '../types/event';
import rawEvents from '../../data/events.json';
import rawPastEvents from '../../data/past-events.json';
import { currentCategories, decodeEntities, withCurrentLinks } from '../../ingest/lib/utils.mjs';
import { splitDescription } from '../lib/details.mjs';
import { overnightEnd } from '../lib/dates.mjs';
// Renamed categories read as their new names until the next refresh rewrites the data.
// The organizer and how-to-join line become fields of their own (see src/lib/details.mjs).
// An end saved as before its start runs past midnight; it reads as the next day until a refresh rewrites it.
const readable = (e: EventRecord) => {
  // Codes such as &ndash; saved before the ingest decoded them.
  const { text, organizer, howToJoin } = splitDescription(decodeEntities(e.description || ''), { footer: e.sources?.some((s) => s.provider === 'manual') });
  return { ...withCurrentLinks(e), ...(e.endAt && { endAt: overnightEnd(e.startAt, e.endAt) }), categories: currentCategories(e.categories), description: text, ...(organizer && { organizer }), ...(howToJoin && { howToJoin }) };
};
export const events = (rawEvents as EventRecord[]).map(readable);
// Ended events whose pages stay up for a while (see ingest/lib/past.mjs).
export const pastEvents = (rawPastEvents as EventRecord[]).map(readable);
