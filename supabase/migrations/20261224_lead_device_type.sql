-- ============================================================================
-- Lead device type (2026-12-24)
-- Records which kind of device the lead submitted from: desktop | mobile | tablet | unknown.
-- Detected server-side from the User-Agent header (refined by browser hints).
-- Safe to run more than once.
-- ============================================================================

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS device_type text;

ALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_device_type_check;
ALTER TABLE public.leads ADD CONSTRAINT leads_device_type_check
  CHECK (device_type IS NULL OR device_type IN ('desktop', 'mobile', 'tablet', 'unknown'));

CREATE INDEX IF NOT EXISTS leads_device_type_idx ON public.leads (device_type);

NOTIFY pgrst, 'reload schema';
