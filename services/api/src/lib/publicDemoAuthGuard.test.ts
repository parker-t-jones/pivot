import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { config as loadEnv } from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from './database.types.js';

/**
 * The public web demo's email and password ship in the web bundle, so anyone can call Supabase
 * Auth as that user without going through the API. Migration 20261205120000 adds a
 * `BEFORE UPDATE ON auth.users` trigger that refuses login changes while `is_public_demo` is on.
 * This runs through real GoTrue: a password sign-in must still work, and a password, email, or
 * metadata change must fail, from the user's own session and from the admin API alike.
 */

const envFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.env');
loadEnv({ path: envFile, quiet: true });

const supabaseUrl = process.env['SUPABASE_URL'];
const serviceRoleKey = process.env['SUPABASE_SERVICE_ROLE_KEY'];

function isLoopback(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1';
  } catch {
    return false;
  }
}

const localReady = Boolean(supabaseUrl && serviceRoleKey && isLoopback(supabaseUrl));

const FIXTURE_EMAIL = 'public-demo-auth-guard@localhost.test';
const FIXTURE_PASSWORD = 'public-demo-guard-local-only';
const ROTATED_PASSWORD = 'public-demo-guard-rotated';

function client(): SupabaseClient<Database> {
  return createClient<Database>(supabaseUrl as string, serviceRoleKey as string, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function removeFixture(admin: SupabaseClient<Database>): Promise<void> {
  const { data, error } = await admin
    .from('users')
    .select('id')
    .eq('email', FIXTURE_EMAIL)
    .maybeSingle();
  if (error) throw error;
  if (!data) return;
  const { error: deleteError } = await admin.auth.admin.deleteUser(data.id);
  if (deleteError) throw deleteError;
}

describe.skipIf(!localReady)('public demo Auth guard', () => {
  let admin: SupabaseClient<Database>;
  let userId: string;

  beforeAll(async () => {
    admin = client();
    await removeFixture(admin);
    const { data, error } = await admin.auth.admin.createUser({
      email: FIXTURE_EMAIL,
      password: FIXTURE_PASSWORD,
      email_confirm: true,
    });
    if (error) throw error;
    userId = data.user.id;
    const { error: flagError } = await admin
      .from('users')
      .update({ is_demo: true, is_public_demo: true })
      .eq('id', userId);
    if (flagError) throw flagError;
  });

  afterAll(async () => {
    if (admin) await removeFixture(admin);
  });

  it('keeps sign-in working and refuses every login change', async () => {
    const visitor = client();
    const signedIn = await visitor.auth.signInWithPassword({
      email: FIXTURE_EMAIL,
      password: FIXTURE_PASSWORD,
    });
    expect(signedIn.error).toBeNull();

    const password = await visitor.auth.updateUser({ password: 'someone-else-owns-this-now' });
    expect(password.error).not.toBeNull();

    const email = await visitor.auth.updateUser({ email: 'attacker@localhost.test' });
    expect(email.error).not.toBeNull();

    const metadata = await visitor.auth.updateUser({ data: { note: 'graffiti' } });
    expect(metadata.error).not.toBeNull();

    const adminPassword = await admin.auth.admin.updateUserById(userId, {
      password: ROTATED_PASSWORD,
    });
    expect(adminPassword.error).not.toBeNull();

    const { data: authUser, error: readError } = await admin.auth.admin.getUserById(userId);
    expect(readError).toBeNull();
    expect(authUser.user?.email).toBe(FIXTURE_EMAIL);
    expect(authUser.user?.user_metadata?.['note']).toBeUndefined();

    const again = await client().auth.signInWithPassword({
      email: FIXTURE_EMAIL,
      password: FIXTURE_PASSWORD,
    });
    expect(again.error).toBeNull();
  });

  it('allows a password rotation once is_public_demo is turned off', async () => {
    const { error: offError } = await admin
      .from('users')
      .update({ is_public_demo: false })
      .eq('id', userId);
    expect(offError).toBeNull();

    const rotated = await admin.auth.admin.updateUserById(userId, { password: ROTATED_PASSWORD });
    expect(rotated.error).toBeNull();

    const signedIn = await client().auth.signInWithPassword({
      email: FIXTURE_EMAIL,
      password: ROTATED_PASSWORD,
    });
    expect(signedIn.error).toBeNull();
  });

  it('refuses is_public_demo on an account that is not is_demo', async () => {
    const { error } = await admin
      .from('users')
      .update({ is_demo: false, is_public_demo: true })
      .eq('id', userId);
    expect(error).not.toBeNull();
  });
});
