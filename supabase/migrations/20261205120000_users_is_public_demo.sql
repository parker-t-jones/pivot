-- Public web demo account (app.pivot-sports.app/demo, linked from Parker's portfolio).
--
-- A public demo user is also is_demo, so every existing demo write block in the API applies.
-- Its email and password are inlined in the web bundle, so it needs more than is_demo:
--   * The API refuses push registration and custom game links (services/api/src/lib/demoAccount.ts).
--   * The trigger below refuses Supabase Auth changes to its own login. Anyone with the
--     public credentials can call Auth directly, so the API never sees these requests.
--
-- The App Store reviewer account keeps is_public_demo = false and is unaffected.
-- Set only by SQL. The API never writes this column.
--
-- To rotate the public demo password later: set is_public_demo = false for that row,
-- change the password in the dashboard, then set it back to true.

ALTER TABLE public.users
  ADD COLUMN is_public_demo boolean NOT NULL DEFAULT false;

ALTER TABLE public.users
  ADD CONSTRAINT users_public_demo_is_demo CHECK (NOT is_public_demo OR is_demo);

COMMENT ON COLUMN public.users.is_public_demo IS
  'Public web demo account whose credentials ship in the web bundle. Requires is_demo. Blocks push registration, game links, and Auth login changes. Never set from a client request.';

-- Fires for every auth.users update, as supabase_auth_admin. Sign-in only touches
-- last_sign_in_at / updated_at, which stay allowed. A raised exception makes GoTrue
-- return an error and leaves the row unchanged.
CREATE FUNCTION public.guard_public_demo_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.users WHERE id = OLD.id AND is_public_demo
  ) THEN
    RETURN NEW;
  END IF;

  IF NEW.encrypted_password IS DISTINCT FROM OLD.encrypted_password
    OR NEW.email IS DISTINCT FROM OLD.email
    OR NEW.phone IS DISTINCT FROM OLD.phone
    OR NEW.raw_user_meta_data IS DISTINCT FROM OLD.raw_user_meta_data
    -- Pending changes and emailed tokens. Clearing one back to empty stays allowed.
    OR (COALESCE(NEW.email_change, '') <> '' AND NEW.email_change IS DISTINCT FROM OLD.email_change)
    OR (COALESCE(NEW.phone_change, '') <> '' AND NEW.phone_change IS DISTINCT FROM OLD.phone_change)
    OR (COALESCE(NEW.recovery_token, '') <> '' AND NEW.recovery_token IS DISTINCT FROM OLD.recovery_token)
    OR (COALESCE(NEW.reauthentication_token, '') <> ''
      AND NEW.reauthentication_token IS DISTINCT FROM OLD.reauthentication_token)
  THEN
    RAISE EXCEPTION 'demo_account_fixed: the public demo login cannot be changed'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_public_demo_auth_user() FROM PUBLIC, anon, authenticated;
-- GoTrue updates auth.users as supabase_auth_admin, which fires this trigger.
GRANT EXECUTE ON FUNCTION public.guard_public_demo_auth_user() TO supabase_auth_admin;

CREATE TRIGGER guard_public_demo_auth_user
  BEFORE UPDATE ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_public_demo_auth_user();
