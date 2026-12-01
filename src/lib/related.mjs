// Other events to look at from an event's page: a few upcoming ones, the best match first. Links between event
// pages give visitors a next click and search engines a route from one page to another (#164).
import { nextOccurrence, toInstant } from './dates.mjs';

export const RELATED_LIMIT = 4;
const MAX_PER_VENUE = 2;

const startMs = (e, now) => toInstant(nextOccurrence(e, now)).getTime();
// "Other" says nothing about what an event is, so two events that are both only "Other" are not alike.
// One venue under its spelling variants ("Ministry of Sound: Dehradun", "Ministry of Sound Dehradun").
const venueKey = (e) => String(e.venue?.name || e.slug).toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s*dehradun$/, '').trim();
const kinds = (e) => (e.categories || []).filter((c) => c !== 'Other');

/**
 * Up to `limit` of `candidates` (the upcoming, listed events) to show on `event`'s page: events that share a
 * category and the area first, then events that share a category, then the rest. Within each group the events
 * closest in date to this one come first, so an event weeks away shows what else is on around then. No more than
 * two from one venue, so three workshops at one cafe don't fill the list. The event itself is never in the list.
 * The area only breaks ties, because many events have none.
 *
 * @template {{ slug: string, id?: string, categories?: string[], venue?: { name?: string, area?: string } }} T
 * @param {T} event
 * @param {T[]} candidates
 * @param {{ limit?: number, now?: number }} [options]
 * @returns {T[]}
 */
export function relatedEvents(event, candidates, { limit = RELATED_LIMIT, now = Date.now() } = {}) {
  const mine = new Set(kinds(event));
  const area = event.venue?.area;
  const mineAt = startMs(event, now);
  const tier = (e) => {
    const sharesKind = kinds(e).some((c) => mine.has(c));
    if (!sharesKind) return 2;
    return area && e.venue?.area === area ? 0 : 1;
  };
  const ranked = candidates
    .filter((e) => e.slug !== event.slug && e.id !== event.id)
    .map((e) => { const at = startMs(e, now); const t = tier(e); return { e, tier: t, key: Math.abs(at - mineAt) }; })
    .sort((a, b) => a.tier - b.tier || a.key - b.key || a.e.slug.localeCompare(b.e.slug));
  const perVenue = new Map();
  const out = [];
  for (const { e } of ranked) {
    const venue = venueKey(e);
    if ((perVenue.get(venue) || 0) >= MAX_PER_VENUE) continue;
    perVenue.set(venue, (perVenue.get(venue) || 0) + 1);
    out.push(e);
    if (out.length === limit) break;
  }
  return out;
}
