-- ============================================================================
-- Security Hardening Migration (2026-12-14)
-- 1. Restrict public.blogs write/delete policy strictly to service_role
-- 2. Remove public SELECT on public.frontdesk_sites (prevent tenant PII/webhook header leak)
-- 3. Remove open anon INSERT policies on public.leads & public.frontdesk_leads
-- 4. Revoke PUBLIC/anon/authenticated EXECUTE on SECURITY DEFINER public.rls_auto_enable()
-- ============================================================================

DROP POLICY IF EXISTS "Service role full access on blogs" ON public.blogs;
CREATE POLICY "Service role full access on blogs"
  ON public.blogs
  FOR ALL
  TO service_role
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Public Widget Site Read" ON public.frontdesk_sites;
DROP POLICY IF EXISTS "Service Role Full Access Sites" ON public.frontdesk_sites;
CREATE POLICY "Service Role Full Access Sites"
  ON public.frontdesk_sites
  FOR ALL
  TO service_role
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "leads_insert_public" ON public.leads;
DROP POLICY IF EXISTS "Service Role Full Access Main Leads" ON public.leads;
CREATE POLICY "Service Role Full Access Main Leads"
  ON public.leads
  FOR ALL
  TO service_role
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Public Lead Submission" ON public.frontdesk_leads;
DROP POLICY IF EXISTS "Service Role Full Access Leads" ON public.frontdesk_leads;
CREATE POLICY "Service Role Full Access Leads"
  ON public.frontdesk_leads
  FOR ALL
  TO service_role
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'rls_auto_enable'
  ) THEN
    REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
  END IF;
END $$;
