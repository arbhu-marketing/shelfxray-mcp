-- ShelfXray MCP query log. NOT applied automatically. Apply by hand on the sxr-accounts Supabase project
-- (ref zfklfvpzgryspzxjofzd) after Gulshan approves, via the SQL editor or `psql`. Free tier only: plain Postgres
-- table + pg_trgm + pg_cron (both included on the free plan). Nothing here needs a paid add-on.
-- Reversible: see 0002_mcp_query_log.down.sql.

create extension if not exists pg_trgm with schema extensions;

create table if not exists public.mcp_query_log (
  id           bigserial primary key,
  ts           timestamptz not null default now(),
  install_id   text        not null,                 -- HMAC(INSTALL_ID_SECRET, ip|ua), 24 hex. Linkable over time by design.
  tool         text        not null,                 -- tool name, or '(initialize)' for the client-info row
  args         jsonb,                                -- scrubbed tool arguments (emails/phones/long digit runs removed), size-capped
  query_text   text,                                 -- keyword/brand/category/platform/city joined, scrubbed, for text search
  ok           boolean     not null,
  error_type   text,                                 -- fixed label, e.g. unknown_keyword
  error_msg    text,                                 -- first line of the error, scrubbed, max 200 chars
  latency_ms   integer,
  client_name  text,                                 -- from initialize clientInfo.name (only on the '(initialize)' row)
  constraint mcp_query_log_sizes check (char_length(coalesce(error_msg, '')) <= 200 and char_length(coalesce(query_text, '')) <= 300)
);

create index if not exists mcp_query_log_ts_idx          on public.mcp_query_log (ts desc);
create index if not exists mcp_query_log_install_ts_idx  on public.mcp_query_log (install_id, ts desc);
create index if not exists mcp_query_log_tool_idx        on public.mcp_query_log (tool);
create index if not exists mcp_query_log_text_trgm_idx   on public.mcp_query_log using gin (query_text extensions.gin_trgm_ops);

-- Row Level Security on, and NO policies: anon/authenticated can read or write nothing.
-- The service role (used only by the Vercel function) bypasses RLS.
alter table public.mcp_query_log enable row level security;
revoke all on public.mcp_query_log from anon, authenticated;
revoke all on sequence public.mcp_query_log_id_seq from anon, authenticated;

-- Aggregates for GET /queries/top (service role only).
create or replace function public.mcp_query_top(p_days integer default 7)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with w as (
    select * from public.mcp_query_log
    where ts >= now() - make_interval(days => greatest(1, least(coalesce(p_days, 7), 90))) and tool <> '(initialize)'
  )
  select jsonb_build_object(
    'days', greatest(1, least(coalesce(p_days, 7), 90)),
    'total_calls', (select count(*) from w),
    'failed_calls', (select count(*) from w where not ok),
    'distinct_installs', (select count(distinct install_id) from w),
    'top_queries', coalesce((select jsonb_agg(x) from (
        select tool, query_text, count(*) as calls, count(*) filter (where not ok) as failures
        from w group by tool, query_text order by calls desc, tool limit 20) x), '[]'::jsonb),
    'top_tools', coalesce((select jsonb_agg(x) from (
        select tool, count(*) as calls, count(*) filter (where not ok) as failures, round(avg(latency_ms)) as avg_latency_ms
        from w group by tool order by calls desc) x), '[]'::jsonb),
    'top_error_types', coalesce((select jsonb_agg(x) from (
        select error_type, count(*) as n from w where not ok group by error_type order by n desc limit 20) x), '[]'::jsonb),
    'top_clients', coalesce((select jsonb_agg(x) from (
        select client_name, count(distinct install_id) as installs from public.mcp_query_log
        where tool = '(initialize)' and client_name is not null
          and ts >= now() - make_interval(days => greatest(1, least(coalesce(p_days, 7), 90)))
        group by client_name order by installs desc limit 10) x), '[]'::jsonb)
  );
$$;
revoke all on function public.mcp_query_top(integer) from public, anon, authenticated;
grant execute on function public.mcp_query_top(integer) to service_role;

-- Retention: keep 90 days, purge daily at 20:30 UTC (02:00 IST) with pg_cron (included on the free plan).
-- If pg_cron cannot be enabled on the project, run the DELETE below by hand monthly instead.
create extension if not exists pg_cron with schema pg_catalog;
select cron.unschedule(jobid) from cron.job where jobname = 'mcp_query_log_retention';
select cron.schedule('mcp_query_log_retention', '30 20 * * *', $$delete from public.mcp_query_log where ts < now() - interval '90 days'$$);

-- Deletion on request, by install id (run manually when a user asks):
--   delete from public.mcp_query_log where install_id = '<24-hex id>';
