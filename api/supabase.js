// Bridge's one server function, on Vercel. Supabase's account API only answers its own
// website, so the browser asks here and this asks Supabase, passing along the access
// token the person pasted into Bridge. It keeps nothing, and does only these reads:
//   GET /api/supabase?op=projects            your projects and their status
//   GET /api/supabase?op=health&ref=…        whether each part of a project answers
//   GET /api/supabase?op=usage&ref=…         what a project is used for, in numbers
// Every query below is fixed here and read-only; nothing from the request reaches SQL.

const API = "https://api.supabase.com/v1";
// The GitHub Pages copy of Bridge, and local development. The Vercel copy is same-origin.
const ORIGINS = [/^https:\/\/[a-z0-9-]+\.github\.io$/i, /^http:\/\/localhost(:\d+)?$/];

const USAGE = `select json_build_object(
  'users', (select count(*) from auth.users),
  'anon', (select count(*) from auth.users where is_anonymous),
  'active7', (select count(*) from auth.users where last_sign_in_at > now() - interval '7 days'),
  'new7', (select count(*) from auth.users where created_at > now() - interval '7 days'),
  'daily', (select json_agg(n order by d) from (select d, (select count(*) from auth.users where created_at < d + interval '1 day') as n from generate_series(current_date - 13, current_date, interval '1 day') as d) as x),
  'providers', (select coalesce(json_agg(distinct provider), '[]') from auth.identities),
  'dbBytes', pg_database_size(current_database()),
  'tables', (select count(*) from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'),
  'functions', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'),
  'realtime', (select count(*) from pg_publication_tables where pubname = 'supabase_realtime'),
  'buckets', (select count(*) from storage.buckets),
  'cron', to_regclass('cron.job') is not null
) as u`;
const JOBS = `select json_build_object(
  'jobs', (select count(*) from cron.job where active),
  'ran', (select count(*) from cron.job_run_details where start_time > now() - interval '24 hours'),
  'ok', (select count(*) from cron.job_run_details where start_time > now() - interval '24 hours' and status = 'succeeded')
) as j`;

function cors(request) {
  const origin = request.headers.get("origin");
  if (!origin || !ORIGINS.some((r) => r.test(origin))) return {};
  return { "access-control-allow-origin": origin, "access-control-allow-headers": "authorization", "access-control-allow-methods": "GET", vary: "origin" };
}
const reply = (request, body, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store", ...cors(request) } });

async function call(token, path, init = {}) {
  const res = await fetch(API + path, { ...init, headers: { authorization: token, "content-type": "application/json", ...init.headers } });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = { message: text.slice(0, 200) }; }
  if (!res.ok) throw Object.assign(new Error(body?.message || `Supabase answered ${res.status}`), { status: res.status });
  return body;
}
// Supabase's read-only endpoint first; if its role can't see a table Bridge counts, the
// standard one inside a read-only transaction.
const sql = async (token, ref, query) => {
  const run = (path, q) => call(token, `/projects/${ref}/database/${path}`, { method: "POST", body: JSON.stringify({ query: q }) });
  const rows = await run("query/read-only", query).catch((err) => (err.status === 401 ? Promise.reject(err) : run("query", `begin read only; ${query}; commit;`)));
  const row = Array.isArray(rows) ? rows.find((r) => r && Object.keys(r).length) : null;
  return row ? Object.values(row)[0] : null;
};

export function OPTIONS(request) {
  return new Response(null, { status: 204, headers: cors(request) });
}

export async function GET(request) {
  const url = new URL(request.url);
  const op = url.searchParams.get("op"), ref = url.searchParams.get("ref") || "";
  const token = request.headers.get("authorization") || "";
  if (!/^Bearer sbp_[\w-]+$/.test(token)) return reply(request, { message: "Add a Supabase access token (it starts with sbp_)." }, 401);
  if (op !== "projects" && !/^[a-z0-9]{20}$/.test(ref)) return reply(request, { message: "Which project?" }, 400);
  try {
    if (op === "projects") {
      const list = await call(token, "/projects");
      return reply(request, list.map((p) => ({ ref: p.ref || p.id, name: p.name, region: p.region, status: p.status, created: p.created_at })));
    }
    if (op === "health") {
      const services = ["db", "auth", "realtime", "rest", "storage"].map((s) => `services=${s}`).join("&");
      const [project, health] = await Promise.all([call(token, `/projects/${ref}`), call(token, `/projects/${ref}/health?${services}`).catch(() => [])]);
      return reply(request, { status: project.status, name: project.name, region: project.region, services: (health || []).map((h) => ({ name: h.name, healthy: !!h.healthy, status: h.status })) });
    }
    if (op === "usage") {
      const [usage, fns] = await Promise.all([sql(token, ref, USAGE), call(token, `/projects/${ref}/functions`).catch(() => [])]);
      const jobs = usage?.cron ? await sql(token, ref, JOBS).catch(() => null) : null;
      return reply(request, { ...usage, jobs, edge: (fns || []).length });
    }
    return reply(request, { message: "Unknown request." }, 400);
  } catch (err) {
    return reply(request, { message: err.status === 401 ? "Supabase didn't accept that token." : err.message }, err.status === 401 ? 401 : 502);
  }
}
