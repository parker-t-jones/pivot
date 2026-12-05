import { describe, expect, it, vi } from 'vitest';

import {
  isDemoLaunchParam,
  isPublicDemoEmail,
  publicDemoCredentials,
  resolveDemoLaunch,
} from './publicDemo';

const ENV = { email: ' Demo-Web@Pivot-Sports.app ', password: 'public-demo-password' };
const CREDS = { email: 'demo-web@pivot-sports.app', password: 'public-demo-password' };

describe('publicDemoCredentials', () => {
  it('turns the feature on for web only when both variables are set', () => {
    expect(publicDemoCredentials('web', ENV)).toEqual(CREDS);
    expect(publicDemoCredentials('ios', ENV)).toBeNull();
    expect(publicDemoCredentials('web', { email: undefined, password: 'x' })).toBeNull();
    expect(publicDemoCredentials('web', { email: 'a@b.co', password: undefined })).toBeNull();
    expect(publicDemoCredentials('web', { email: '   ', password: 'x' })).toBeNull();
    expect(publicDemoCredentials('web', { email: 'a@b.co', password: '' })).toBeNull();
  });

  it('reads EXPO_PUBLIC_DEMO_EMAIL and EXPO_PUBLIC_DEMO_PASSWORD at call time', () => {
    vi.stubEnv('EXPO_PUBLIC_DEMO_EMAIL', ENV.email);
    vi.stubEnv('EXPO_PUBLIC_DEMO_PASSWORD', ENV.password);
    try {
      expect(publicDemoCredentials('web')).toEqual(CREDS);
      expect(publicDemoCredentials('ios')).toBeNull();
      vi.stubEnv('EXPO_PUBLIC_DEMO_PASSWORD', '');
      expect(publicDemoCredentials('web')).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('isPublicDemoEmail', () => {
  it('matches the demo email regardless of case and spacing', () => {
    expect(isPublicDemoEmail('DEMO-WEB@pivot-sports.app ', CREDS)).toBe(true);
  });

  it('never matches a real account, a missing email, or a disabled feature', () => {
    expect(isPublicDemoEmail('parker@example.com', CREDS)).toBe(false);
    expect(isPublicDemoEmail('demo@pivot-sports.app', CREDS)).toBe(false);
    expect(isPublicDemoEmail(undefined, CREDS)).toBe(false);
    expect(isPublicDemoEmail(null, CREDS)).toBe(false);
    expect(isPublicDemoEmail('demo-web@pivot-sports.app', null)).toBe(false);
  });
});

describe('isDemoLaunchParam', () => {
  it('accepts 1 and true only', () => {
    expect(isDemoLaunchParam('1')).toBe(true);
    expect(isDemoLaunchParam('TRUE')).toBe(true);
    expect(isDemoLaunchParam(['1', '0'])).toBe(true);
    expect(isDemoLaunchParam(undefined)).toBe(false);
    expect(isDemoLaunchParam('')).toBe(false);
    expect(isDemoLaunchParam('0')).toBe(false);
    expect(isDemoLaunchParam('yes')).toBe(false);
  });
});

describe('resolveDemoLaunch', () => {
  const base = { isLoading: false, credentials: CREDS, sessionEmail: null, hasSession: false };

  it('signs in a signed-out visitor once the session has loaded', () => {
    expect(resolveDemoLaunch({ ...base, isLoading: true })).toBe('wait');
    expect(resolveDemoLaunch(base)).toBe('sign_in');
  });

  it('opens the demo for a visitor who is already in it', () => {
    expect(
      resolveDemoLaunch({ ...base, hasSession: true, sessionEmail: 'demo-web@pivot-sports.app' }),
    ).toBe('open_demo');
  });

  it('keeps a real signed-in account instead of replacing it with the demo', () => {
    expect(
      resolveDemoLaunch({ ...base, hasSession: true, sessionEmail: 'parker@example.com' }),
    ).toBe('keep_real_session');
  });

  it('does nothing demo-related when the feature is off', () => {
    expect(resolveDemoLaunch({ ...base, credentials: null })).toBe('disabled');
    expect(resolveDemoLaunch({ ...base, credentials: null, isLoading: true })).toBe('disabled');
  });
});
