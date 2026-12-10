-- Lead validation, reviewable outreach drafts, suppression, and send tracking.
-- Apply after 001_create_leads.sql. All application access is server-side.

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS location_name TEXT,
  ADD COLUMN IF NOT EXISTS business_category TEXT,
  ADD COLUMN IF NOT EXISTS email_validation_status TEXT NOT NULL DEFAULT 'unverified'
    CHECK (email_validation_status IN ('valid', 'invalid', 'unverified')),
  ADD COLUMN IF NOT EXISTS email_validation_reason TEXT,
  ADD COLUMN IF NOT EXISTS email_validated_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.outreach_suppressions (
  email TEXT PRIMARY KEY,
  reason TEXT NOT NULL CHECK (reason IN ('invalid', 'unsubscribe', 'hard_bounce', 'manual')),
  source TEXT NOT NULL DEFAULT 'application',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.outreach_drafts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  lead_id UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  sender_offer TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFTED'
    CHECK (status IN ('DRAFTED', 'APPROVED', 'QUEUED', 'SENT', 'FAILED', 'BOUNCED', 'REPLIED', 'UNSUBSCRIBED', 'SKIPPED', 'DRY_RUN')),
  unsubscribe_token_hash TEXT UNIQUE,
  approved_at TIMESTAMPTZ,
  queued_at TIMESTAMPTZ,
  send_after TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  provider_message_id TEXT,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_outreach_drafts_status_due
  ON public.outreach_drafts (status, send_after);
CREATE INDEX IF NOT EXISTS idx_outreach_drafts_lead_created
  ON public.outreach_drafts (lead_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_outreach_drafts_email
  ON public.outreach_drafts (lower(email));

CREATE TABLE IF NOT EXISTS public.outreach_send_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  draft_id UUID REFERENCES public.outreach_drafts(id) ON DELETE SET NULL,
  email TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('queued', 'dry_run', 'sent', 'failed', 'hard_bounce', 'soft_bounce', 'reply', 'unsubscribed')),
  provider_message_id TEXT,
  details JSONB NOT NULL DEFAULT '{}'::JSONB,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_outreach_events_type_time
  ON public.outreach_send_events (event_type, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_outreach_events_email_time
  ON public.outreach_send_events (lower(email), occurred_at DESC);

CREATE TABLE IF NOT EXISTS public.outreach_settings (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  daily_cap INTEGER NOT NULL DEFAULT 20 CHECK (daily_cap BETWEEN 1 AND 500),
  min_delay_seconds INTEGER NOT NULL DEFAULT 90 CHECK (min_delay_seconds BETWEEN 30 AND 86400),
  max_delay_seconds INTEGER NOT NULL DEFAULT 420 CHECK (max_delay_seconds BETWEEN min_delay_seconds AND 86400),
  bounce_pause_threshold NUMERIC(4,3) NOT NULL DEFAULT 0.050 CHECK (bounce_pause_threshold BETWEEN 0.001 AND 1),
  bounce_pause_minimum INTEGER NOT NULL DEFAULT 10 CHECK (bounce_pause_minimum BETWEEN 1 AND 1000),
  paused BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO public.outreach_settings (singleton) VALUES (TRUE) ON CONFLICT (singleton) DO NOTHING;

ALTER TABLE public.outreach_suppressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outreach_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outreach_send_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outreach_settings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.outreach_suppressions, public.outreach_drafts, public.outreach_send_events, public.outreach_settings FROM anon, authenticated;
GRANT ALL ON public.outreach_suppressions, public.outreach_drafts, public.outreach_send_events, public.outreach_settings TO service_role;

CREATE POLICY "Server manages outreach suppressions" ON public.outreach_suppressions
  FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Server manages outreach drafts" ON public.outreach_drafts
  FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Server manages outreach events" ON public.outreach_send_events
  FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Server manages outreach settings" ON public.outreach_settings
  FOR ALL TO service_role USING (true) WITH CHECK (true);
