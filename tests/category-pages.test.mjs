import test from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORY_NAMES } from '../ingest/lib/utils.mjs';
import { categoryPages, categoryPath, MIN_INDEXED_EVENTS } from '../src/lib/categories.mjs';

const ev = (n, over = {}) => ({ id: String(n), slug: `e${n}`, title: `E${n}`, startAt: '2030-05-10T18:00:00+05:30', categories: ['Music'], curation: { status: 'published' }, sources: [], ...over });
const page = (events, name, today = '2030-05-01') => categoryPages(events, today).find((p) => p.name === name);

test('every category but Other has a page', () => {
  assert.deepEqual(categoryPages([], '2030-05-01').map((p) => p.name), CATEGORY_NAMES.filter((name) => name !== 'Other'));
  assert.equal(categoryPath('Live shows'), '/category/live-shows/');
  assert.equal(categoryPath('Other'), null);
});

test('a page lists the published events of its category that are not over, soonest first', () => {
  const events = [
    ev(1, { startAt: '2030-05-12T18:00:00+05:30' }),
    ev(2),
    ev(3, { startAt: '2030-04-01T18:00:00+05:30' }),
    ev(4, { curation: { status: 'draft' } }),
    ev(5, { categories: ['Books'] }),
    ev(6, { startAt: '2030-04-28', endAt: '2030-05-02' })
  ];
  assert.deepEqual(page(events, 'Music').events.map((e) => e.id), ['6', '2', '1']);
});

test('a page is indexed only with enough events', () => {
  const events = Array.from({ length: MIN_INDEXED_EVENTS }, (_, i) => ev(i));
  assert.equal(page(events, 'Music').indexed, true);
  assert.equal(page(events.slice(1), 'Music').indexed, false);
});
