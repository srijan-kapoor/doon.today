import type { APIRoute } from 'astro';
import { ingestStatus } from '../data/status';

// When the data this build was made from was refreshed. `npm run check:health` reads it from the live site to
// see that deploys still reach it.
export const GET: APIRoute = () =>
  new Response(JSON.stringify({ ranAt: ingestStatus.ranAt }), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
