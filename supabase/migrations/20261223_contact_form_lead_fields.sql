-- ============================================================================
-- Contact form lead fields (2026-12-23)
-- Adds first/last name, business questions, website answer, message/subject,
-- per-channel contact consent (email / call / SMS) with an audit trail, the
-- submission source and marketing attribution to public.leads.
-- Safe to run more than once.
-- ============================================================================

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS first_name          text,
  ADD COLUMN IF NOT EXISTS last_name           text,
  ADD COLUMN IF NOT EXISTS owns_business       boolean,
  ADD COLUMN IF NOT EXISTS business_type       text,
  ADD COLUMN IF NOT EXISTS has_website         boolean,
  ADD COLUMN IF NOT EXISTS subject             text,
  ADD COLUMN IF NOT EXISTS message             text,
  ADD COLUMN IF NOT EXISTS consent_email       boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS consent_call        boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS consent_sms         boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS contact_consent     text    NOT NULL DEFAULT 'email_only',
  ADD COLUMN IF NOT EXISTS consent_text        text,
  ADD COLUMN IF NOT EXISTS consent_captured_at timestamptz,
  ADD COLUMN IF NOT EXISTS consent_ip          text,
  ADD COLUMN IF NOT EXISTS source_channel      text,
  ADD COLUMN IF NOT EXISTS attribution         jsonb;

-- The flag must always agree with the two booleans
ALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_contact_consent_check;
ALTER TABLE public.leads ADD CONSTRAINT leads_contact_consent_check CHECK (
  contact_consent = CASE
    WHEN consent_call AND consent_sms THEN 'email_call_sms'
    WHEN consent_sms  THEN 'email_sms'
    WHEN consent_call THEN 'email_call'
    ELSE 'email_only'
  END
);

-- Call/SMS consent is only meaningful with a phone number and a recorded consent time
ALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_phone_consent_check;
ALTER TABLE public.leads ADD CONSTRAINT leads_phone_consent_check CHECK (
  NOT (consent_call OR consent_sms)
  OR (phone IS NOT NULL AND phone <> 'Not provided' AND consent_captured_at IS NOT NULL)
);

-- Fast filters for outreach lists ("everyone we may text", "newest leads")
CREATE INDEX IF NOT EXISTS leads_contact_consent_idx ON public.leads (contact_consent);
CREATE INDEX IF NOT EXISTS leads_created_at_idx      ON public.leads (created_at DESC);
CREATE INDEX IF NOT EXISTS leads_email_idx           ON public.leads (lower(email));

-- Existing RLS (service_role only, see 20261214_harden_rls_and_rpc.sql) still applies.

NOTIFY pgrst, 'reload schema';
