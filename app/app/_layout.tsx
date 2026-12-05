import { useFonts } from 'expo-font';
import { Stack, useGlobalSearchParams, useRouter, useSegments } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { LoadingState } from '../components/LoadingState';
import { WebPhoneColumn } from '../components/WebPhoneColumn';
import { SessionProvider, useSession } from '../contexts/SessionContext';
import { getOrCreateDeviceId } from '../lib/deviceId';
import { displayFontMap } from '../lib/fonts';
import { resolveRootAuthRedirect } from '../lib/navigationGates';
import { isDemoLaunchParam, publicDemoCredentials } from '../lib/publicDemo';
import { takePendingAuthEntry } from '../lib/publicDemoSession';
import { registerServiceWorker } from '../lib/webPush';

function RootNavigator() {
  const { isLoading, session } = useSession();
  const segments = useSegments();
  const router = useRouter();
  const params = useGlobalSearchParams<{ demo?: string | string[] }>();
  const inAuthGroup = segments[0] === '(auth)';
  const demoRequested =
    publicDemoCredentials(Platform.OS) !== null && isDemoLaunchParam(params.demo);
  // The fixture preview has no session and no leagues. Production builds never take this branch.
  const devPreview = __DEV__ && segments[0] === 'live-card-preview';
  const redirect = resolveRootAuthRedirect({
    isLoading,
    hasSession: !!session,
    inAuthGroup,
    devPreview,
    topSegment: segments[0],
    demoRequested,
  });

  useEffect(() => {
    if (redirect === 'redirect_demo') {
      router.replace('/demo');
      return;
    }
    if (redirect === 'redirect_auth') {
      router.replace(takePendingAuthEntry() ?? '/(auth)/welcome');
      return;
    }
    if (redirect === 'redirect_app') {
      router.replace('/(app)');
    }
  }, [redirect, router]);

  if (redirect === 'wait') {
    return <LoadingState message="Checking your session…" step={2} steps={5} />;
  }

  if (redirect === 'redirect_auth' || redirect === 'redirect_app' || redirect === 'redirect_demo') {
    return <LoadingState message="Opening your screen…" step={3} steps={5} />;
  }

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="(auth)" />
      <Stack.Screen name="(app)" />
      <Stack.Screen name="reset-password" />
      <Stack.Screen name="demo" />
      <Stack.Screen name="live-card-preview" />
    </Stack>
  );
}

export default function RootLayout() {
  const [fontsLoaded] = useFonts(displayFontMap);

  useEffect(() => {
    void getOrCreateDeviceId();
    if (Platform.OS === 'web') registerServiceWorker();
  }, []);

  if (!fontsLoaded) {
    return (
      <SafeAreaProvider>
        <WebPhoneColumn>
          <LoadingState message="Loading fonts…" step={1} steps={5} />
        </WebPhoneColumn>
      </SafeAreaProvider>
    );
  }

  return (
    // Sprint 6 Phase 6: `FlagEventBanner` reads safe-area insets so it slides in below the status
    // bar/notch. `expo-router`'s bundled `react-navigation` already wraps screens in a
    // `SafeAreaProvider` internally, but `NotificationBannerHost` renders as an overlay sibling to
    // (not nested inside) the navigator, so it needs its own provider higher up the tree.
    // `WebPhoneColumn` is a no-op view on native.
    <SafeAreaProvider>
      <WebPhoneColumn>
        <SessionProvider>
          <RootNavigator />
        </SessionProvider>
      </WebPhoneColumn>
    </SafeAreaProvider>
  );
}
