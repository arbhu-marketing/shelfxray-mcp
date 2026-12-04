select cron.unschedule(jobid) from cron.job where jobname = 'mcp_query_log_retention';
drop function if exists public.mcp_query_top(integer);
drop table if exists public.mcp_query_log;
