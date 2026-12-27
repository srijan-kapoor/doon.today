import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { regroupByDay } from '../src/scripts/regroup.mjs';

const row = (name, start, end = start, extra = '') => `<article class="event-row" data-name="${name}" data-start-date="${start}" data-end-date="${end}" ${extra}><div class="event-time" data-start-time="6:00 pm">6:00 pm</div></article>`;

test('rows from an older build move to the reader’s day, and ended ones go', () => {
  const { document } = new JSDOM(`<section class="day-group" data-date="2030-05-01">${row('over', '2030-05-01')}${row('running', '2030-05-01', '2030-05-04')}${row('dates', '2030-05-01', '2030-05-09', 'data-days="2030-05-01 2030-05-09"')}${row('today', '2030-05-02')}${row('club', '2030-05-02', '2030-05-02', 'data-community="yes"')}</section>`).window;
  const groups = regroupByDay(document, [...document.querySelectorAll('.event-row')], '2030-05-02', { headingTag: 'h2', dateFormat: new Intl.DateTimeFormat('en-IN', { day: 'numeric', timeZone: 'Asia/Kolkata' }) });
  assert.deepEqual(groups.map((g) => [g.dataset.date, [...g.querySelectorAll('.event-row')].map((r) => r.dataset.name)]), [
    ['2030-05-02', ['club', 'running', 'today']],
    ['2030-05-09', ['dates']]
  ]);
  assert.equal(groups[0].querySelector('[data-name="running"] .event-time').textContent, 'Until 4 May');
  assert.equal(document.querySelectorAll('.day-group').length, 0, 'old sections are cleared');
});
