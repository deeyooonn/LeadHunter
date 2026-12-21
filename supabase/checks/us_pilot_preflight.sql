-- Read-only inventory. Run on the intended LeadHunter project before migration 003.
-- Does not return business contact details, tokens, or credentials.
SELECT current_database() AS database_name, current_user AS database_role;

SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN ('leads','outreach_drafts','outreach_suppressions','outreach_send_events',
                    'outreach_settings','discovery_city_cache','discovery_service_leases')
ORDER BY table_name;

SELECT table_name,column_name,data_type
FROM information_schema.columns
WHERE table_schema='public' AND table_name='leads'
  AND column_name IN ('place_id','location_name','business_category','email_validation_status','website_audit')
ORDER BY column_name;

SELECT n.nspname AS schema_name,p.proname AS function_name,p.prosecdef AS security_definer,
       p.proacl AS grants
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN ('claim_discovery_service','release_discovery_service');

-- Run these counts after confirming the four existing tables above are present.
SELECT 'leads' AS table_name,count(*) AS rows FROM public.leads
UNION ALL SELECT 'outreach_drafts',count(*) FROM public.outreach_drafts
UNION ALL SELECT 'outreach_suppressions',count(*) FROM public.outreach_suppressions
UNION ALL SELECT 'outreach_send_events',count(*) FROM public.outreach_send_events;
