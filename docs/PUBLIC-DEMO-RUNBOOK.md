# Public web demo

`https://app.pivot-sports.app/demo` signs a visitor into a shared, read-only demo account with no sign-up and opens the demo game day. `https://app.pivot-sports.app/?demo=1` goes to the same place. The portfolio's Pivot button links here. Web only: the code turns the feature off on iOS even if the variables are set.

## How it stays read-only

The demo email and password are `EXPO_PUBLIC_` build variables, so they are public in the web bundle. That is acceptable only because:

- The account is `users.is_demo = true`, so every existing demo block applies: the API answers with the fixture live game and lineup and refuses writes with `demo_account_fixed` (picks, stakes, leagues, slip imports, preferences, streaming services, account deletion, the password-change preflight).
- The account is also `users.is_public_demo = true` (migration `20261205120000_users_is_public_demo.sql`), which adds:
  - The API refuses `POST /me/push-token`, `POST /me/web-push-subscription`, and `PUT`/`DELETE /game-links/:gameId`. One visitor's phone, browser, or stream link would otherwise reach every other visitor, and a browser subscription upsert would move a real user's row onto the demo.
  - A `BEFORE UPDATE ON auth.users` trigger refuses changes to the account's password, email, phone, user metadata, and password-recovery or reauthentication tokens. Anyone holding the public credentials can call Supabase Auth directly, so the API never sees these requests. Sign-in still works.
- The client signs the demo out with `scope: 'local'` (a global sign-out would end every visitor's session) and skips push cleanup (which could unsubscribe a real user's browser alerts). It hides Enable desktop alerts and skips the notifications screen for the demo.

The App Store reviewer account (`demo@pivot-sports.app`) keeps `is_public_demo = false`. Its credentials stay private, and its behavior is unchanged.

## Set up (Parker, hosted)

Do these in order. The API and migration must be live before the web build carries the credentials.

1. Apply the migration to the hosted project: `npx supabase db push` (linked to `taucqrptzfyzhfzpinzo`). Check in the Table Editor that `public.users` has `is_public_demo`, and under Database → Triggers (schema `auth`) that `guard_public_demo_auth_user` exists.
2. Authentication → Users → Add user → Create new user:
   - Email: `demo-web@pivot-sports.app` (any address you control, but not the reviewer's `demo@pivot-sports.app`).
   - Password: a new random password, not one used anywhere else.
   - Auto Confirm User: on.
3. SQL Editor, replacing the email if you used another:

   ```sql
   UPDATE public.users
   SET is_demo = true, is_public_demo = true, preferences = '{}'::jsonb
   WHERE email = 'demo-web@pivot-sports.app';

   -- The fixture's watch links use the account's streaming services (same as seed:demo-user).
   INSERT INTO public.user_app_presence (user_id, service, has_subscription)
   SELECT id, 'directv', true FROM public.users WHERE email = 'demo-web@pivot-sports.app'
   ON CONFLICT (user_id, service) DO UPDATE SET has_subscription = true;

   -- Expect two rows: the reviewer with is_public_demo false, the web demo with true.
   SELECT email, is_demo, is_public_demo, subscription_tier, expo_push_token
   FROM public.users
   WHERE is_demo
   ORDER BY email;
   ```

4. Leave these Auth settings as they are by default: Allow manual linking off, and Single session per user off (on, it would sign visitors out of each other).
5. Deploy the API: `fly deploy -a pivot-sports-api` on a backend deploy day, not during live games.
6. Merge the PR. Pages builds `main`. Without the variables the demo stays hidden.
7. Pages → `pivot` → Settings → Variables and secrets → Production, add `EXPO_PUBLIC_DEMO_EMAIL` and `EXPO_PUBLIC_DEMO_PASSWORD`, then retry the latest production deployment so the bundle picks them up. Do not add them to EAS or `app/.env`.

## Check

- Open `https://app.pivot-sports.app/demo` in a private window. Expect the demo game day with no sign-in form. Exit goes to Home with the fixture live game and an amber bar that reads "You're exploring a demo account…".
- Open `https://app.pivot-sports.app/?demo=1`. Expect the same.
- On the bar, Sign up. Expect the sign-up form, signed out. Reload: still signed out.
- Open the demo in two private windows, Exit demo in one, reload the other. Expect the other still in the demo.
- Signed in as a real account in a normal window, open `/demo`. Expect your own Home, still signed in as you.

## Rotate or turn off

- Turn off: delete the two Pages variables and retry the deployment. The account can stay.
- Rotate the password: `UPDATE public.users SET is_public_demo = false WHERE email = '…';`, change the password in the dashboard, set it back to `true`, then update the Pages variable and retry the deployment. While `is_public_demo` is true even the dashboard cannot change the login.
