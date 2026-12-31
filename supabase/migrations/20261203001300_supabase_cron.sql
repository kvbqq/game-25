begin;

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;

-- Run this file as postgres in the Supabase SQL Editor.
select cron.schedule('game25-automation', '2 seconds', 'select game25_private.run_automation()');

-- Keep troubleshooting history bounded. This affects only the two GAME25 Cron jobs.
select cron.schedule('game25-cron-history', '15 * * * *', $job$
  delete from cron.job_run_details d using cron.job j
  where d.jobid = j.jobid and j.jobname in ('game25-automation', 'game25-cron-history')
    and j.username = current_user and d.end_time < now() - interval '24 hours'
$job$);

commit;
