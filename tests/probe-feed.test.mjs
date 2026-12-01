import test from 'node:test';
import assert from 'node:assert/strict';
import { probe, summaryRow } from '../scripts/probe-feed.mjs';

test('probe reports status, type, size and the start of the answer, and never throws', async () => {
  const answer = (body, init) => async () => Object.assign(new Response(body, init), { });
  const notFound = await probe('https://example.test/r/x/new/.rss', { fetchImpl: answer('<html>\n  Not   found </html>', { status: 404, headers: { 'content-type': 'text/html; charset=utf-8', server: 'snooserv' } }) });
  assert.equal(notFound.ok, false);
  assert.equal(notFound.status, 404);
  assert.equal(notFound.contentType, 'text/html; charset=utf-8');
  assert.equal(notFound.server, 'snooserv');
  assert.equal(notFound.start, '<html> Not found </html>', 'whitespace is collapsed');
  assert.equal(summaryRow(notFound), '| https://example.test/r/x/new/.rss | 404 | text/html | 28 | <html> Not found </html> |');

  const feed = await probe('https://example.test/feed', { fetchImpl: answer('<feed><entry/></feed>', { status: 200, headers: { 'content-type': 'application/atom+xml' } }) });
  assert.equal(feed.ok, true);
  assert.equal(feed.bytes, '<feed><entry/></feed>'.length);

  const down = await probe('https://example.test/down', { fetchImpl: async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); } });
  assert.equal(down.status, null);
  assert.equal(down.error, 'TypeError: fetch failed (ECONNRESET)');
  assert.match(summaryRow(down), /\| no response \|/);
});
