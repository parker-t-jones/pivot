import { Redirect, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { ErrorState } from '../components/ErrorState';
import { LoadingState } from '../components/LoadingState';
import { TextButton } from '../components/TextButton';
import { useSession } from '../contexts/SessionContext';
import {
  DEMO_LANDING_HREF,
  DEMO_SIGN_IN_ERROR,
  publicDemoCredentials,
  resolveDemoLaunch,
} from '../lib/publicDemo';
import { signInToPublicDemo } from '../lib/publicDemoSession';
import { theme } from '../lib/theme';

/**
 * `/demo` (and `/?demo=1`, which the root layout sends here): signs a visitor into the shared
 * read-only demo account with no sign-up, then opens the demo game day.
 *
 * - Feature off (web env vars missing, or native): straight to the normal entry point.
 * - A real account already signed in on this browser: left alone and taken to its own Home.
 * - Already in the demo: straight to the landing screen.
 */
export default function DemoLaunchScreen() {
  const router = useRouter();
  const { isLoading, session } = useSession();
  const credentials = useMemo(() => publicDemoCredentials(Platform.OS), []);
  const decision = resolveDemoLaunch({
    isLoading,
    credentials,
    sessionEmail: session?.user.email,
    hasSession: session !== null,
  });

  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const startedAttempt = useRef<number | null>(null);

  useEffect(() => {
    if (decision !== 'sign_in' || !credentials) return;
    // One sign-in per attempt, even if the effect runs again before the session arrives.
    if (startedAttempt.current === attempt) return;
    startedAttempt.current = attempt;
    setFailed(false);
    void signInToPublicDemo(credentials).then((result) => {
      // On success the session context updates and `decision` becomes `open_demo`.
      if (!result.ok) setFailed(true);
    });
  }, [attempt, credentials, decision]);

  if (decision === 'disabled') return <Redirect href="/" />;
  if (decision === 'keep_real_session') return <Redirect href="/(app)" />;
  if (decision === 'open_demo') return <Redirect href={DEMO_LANDING_HREF} />;

  if (failed) {
    return (
      <View style={styles.container}>
        <ErrorState
          message={DEMO_SIGN_IN_ERROR}
          onRetry={() => setAttempt((value) => value + 1)}
          retryLabel="Try again"
        />
        <TextButton
          label="Sign in instead"
          onPress={() => router.replace('/(auth)/sign-in')}
          size="small"
          tone="muted"
        />
      </View>
    );
  }

  return <LoadingState message="Opening the demo…" />;
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    backgroundColor: theme.colors.background,
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.xl,
  },
});
