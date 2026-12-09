ALTER TABLE public.leagues
  ADD COLUMN last_sync_attempt_at timestamptz,
  ADD COLUMN last_sync_error_code text;
