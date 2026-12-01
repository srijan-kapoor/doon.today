// Requests each URL the way the ingest does (Node's fetch, the same headers) and prints what came back: status,
// content type, size and the start of the body. For finding out why a source fails from GitHub's runners, where
// only a runner can tell (see .github/workflows/probe-reddit.yml). Sends the project's own User-Agent and
// changes nothing else about the request.
//
//   node scripts/probe-feed.mjs <url> [<url> ...]
const HEADERS = { 'user-agent': 'Mozilla/5.0 (compatible; doon.today/0.1; +https://doon.today/about)', 'accept-language': 'en-IN,en;q=0.9' };

export async function probe(url, { timeoutMs = 20000, fetchImpl = fetch } = {}) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const r = await fetchImpl(url, { headers: HEADERS, redirect: 'follow', signal: controller.signal });
    const body = await r.text();
    return {
      url, ok: r.ok, status: r.status, finalUrl: r.url, contentType: r.headers.get('content-type'), server: r.headers.get('server'),
      retryAfter: r.headers.get('retry-after'), bytes: body.length, ms: Date.now() - started,
      start: body.slice(0, 160).replace(/\s+/g, ' ').trim()
    };
  } catch (error) {
    return { url, ok: false, status: null, error: `${error.name}: ${error.message}${error.cause ? ` (${error.cause.code || error.cause.message})` : ''}`, ms: Date.now() - started };
  } finally { clearTimeout(timer); }
}

export const summaryRow = (r) => `| ${r.url} | ${r.status ?? 'no response'} | ${r.contentType?.split(';')[0] ?? ''} | ${r.bytes ?? ''} | ${(r.error || r.start || '').replace(/\|/g, '\\|').slice(0, 120)} |`;

if (import.meta.url === `file://${process.argv[1]}`) {
  const urls = process.argv.slice(2);
  if (!urls.length) { console.error('Usage: node scripts/probe-feed.mjs <url> [<url> ...]'); process.exit(2); }
  const rows = [];
  for (const url of urls) {
    const r = await probe(url);
    console.log(JSON.stringify(r));
    rows.push(summaryRow(r));
  }
  const table = ['| URL | Status | Type | Bytes | Start of the answer |', '| --- | --- | --- | --- | --- |', ...rows].join('\n');
  console.log(`\n${table}`);
  // On a runner, the same table goes into the run's summary page.
  if (process.env.GITHUB_STEP_SUMMARY) (await import('node:fs')).appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`);
}
