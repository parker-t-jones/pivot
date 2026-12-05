import { Stack, useGlobalSearchParams, useRouter, useSegments } from 'expo-router';
import { useEffect } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { ErrorState } from '../../components/ErrorState';
import { LoadingState } from '../../components/LoadingState';
import { NotificationBannerHost } from '../../components/NotificationBannerHost';
import { StakeUndoToast } from '../../components/StakeUndoToast';
import { NotificationResponseHandler } from '../../components/NotificationResponseHandler';
import { PublicDemoBar } from '../../components/PublicDemoBar';
import { UpgradeSheet } from '../../components/UpgradeSheet';
import { GameLinksProvider } from '../../contexts/GameLinksContext';
import { LeaguesGateProvider, useLeaguesGate } from '../../contexts/LeaguesGateContext';
import { PushPermissionProvider, usePushPermission } from '../../contexts/PushPermissionContext';
import { useSession } from '../../contexts/SessionContext';
import { SwitchingProvider } from '../../contexts/SwitchingContext';
import { UpgradeSheetProvider } from '../../contexts/UpgradeSheetContext';
import { isConnectDeferredForSession } from '../../lib/connectDeferredSession';
import { homeGameHref } from '../../lib/notificationOpenTarget';
import {
  readNotifPromptSnoozed,
  resolveAppGate,
  webPushConfigured,
  type PushGateStatus,
} from '../../lib/navigationGates';
import { resetToHomeRoot } from '../../lib/navigateAfterConnect';
import { isPublicDemoEmail, publicDemoCredentials } from '../../lib/publicDemo';
import { theme } from '../../lib/theme';

/**
 * Sprint 10 Phase 4 — leagues gate then push catch-all. Tabs live under `(tabs)`; connect /
 * onboarding / edit-lineup remain stack siblings so they cover the tab bar.
 */
function AppNavigator() {
  const { status: pushStatusRaw } = usePushPermission();
  const { status: leaguesStatus, leagueCount, errorMessage, refreshLeagues } = useLeaguesGate();
  const connectDeferred = isConnectDeferredForSession();
  const segments = useSegments();
  const router = useRouter();
  const params = useGlobalSearchParams<{ onboarding?: string }>();
  const routeLeaf = segments[segments.length - 1] as string | undefined;
  const notificationsOnboarding =
    routeLeaf === 'notifications-permission' && params.onboarding === '1';

  const { user } = useSession();
  const publicDemo = isPublicDemoEmail(user?.email, publicDemoCredentials(Platform.OS));
  const pushStatus = pushStatusRaw as PushGateStatus;
  const pushConfigured = webPushConfigured(Platform.OS, process.env.EXPO_PUBLIC_VAPID_PUBLIC_KEY);
  const notifPromptSnoozed = readNotifPromptSnoozed({
    platform: Platform.OS,
    readItem: (key) => globalThis.localStorage.getItem(key),
  });

  const decision = resolveAppGate({
    leaguesStatus,
    leagueCount,
    connectDeferred,
    routeLeaf,
    pushStatus,
    notificationsOnboarding,
    webPushConfigured: pushConfigured,
    notifPromptSnoozed,
    publicDemo,
  });

  const decisionKey =
    decision.action === 'leave_notifications' ? `leave:${decision.destination}` : decision.action;

  useEffect(() => {
    switch (decision.action) {
      case 'redirect_connect':
        router.replace('/(app)/connect-team?onboarding=1');
        break;
      case 'redirect_notifications':
        router.replace('/(app)/notifications-permission');
        break;
      case 'leave_notifications':
        if (decision.destination === 'tour') {
          router.replace('/(app)/onboarding-tour?onboarding=1');
        } else {
          resetToHomeRoot(router);
        }
        break;
      default:
        break;
    }
  }, [decisionKey, decision, router]);

  useEffect(() => {
    if (Platform.OS !== 'web' || !('serviceWorker' in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; gameId?: string } | null;
      if (!data || data.type !== 'pivot-open-game' || typeof data.gameId !== 'string') return;
      if (data.gameId.length === 0) return;
      router.dismissTo(homeGameHref(data.gameId));
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [router]);

  if (decision.action === 'wait') {
    return <LoadingState message="Checking your leagues and alerts…" step={4} steps={5} />;
  }

  if (decision.action === 'leagues_error') {
    return (
      <View style={styles.loadingContainer}>
        <ErrorState
          message={errorMessage ?? 'Could not load your leagues.'}
          onRetry={() => {
            void refreshLeagues();
          }}
        />
      </View>
    );
  }

  if (
    decision.action === 'redirect_connect' ||
    decision.action === 'redirect_notifications' ||
    decision.action === 'leave_notifications'
  ) {
    return <LoadingState message="Opening your screen…" step={5} steps={5} />;
  }

  const stack = (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="notifications-permission" />
      <Stack.Screen name="connect-team" />
      <Stack.Screen name="edit-manual-lineup" />
      <Stack.Screen name="add-stake" />
      <Stack.Screen name="onboarding-streaming" />
      <Stack.Screen name="onboarding-tour" />
      <Stack.Screen name="onboarding-all-set" />
      <Stack.Screen name="demo-game-day" />
      <Stack.Screen name="change-password" />
    </Stack>
  );

  // Native and real accounts render the stack exactly as before.
  if (!publicDemo) return stack;
  return (
    <View style={styles.publicDemo}>
      {/* The game day replay has its own full-width DEMO banner with Exit. */}
      {routeLeaf === 'demo-game-day' ? null : <PublicDemoBar />}
      <View style={styles.publicDemoStack}>{stack}</View>
    </View>
  );
}

export default function AppGroupLayout() {
  return (
    <PushPermissionProvider>
      <LeaguesGateProvider>
        <GameLinksProvider>
          <SwitchingProvider>
            <UpgradeSheetProvider>
              <AppNavigator />
              <StakeUndoToast />
              <NotificationBannerHost />
              {Platform.OS === 'web' ? null : <NotificationResponseHandler />}
              <UpgradeSheet />
            </UpgradeSheetProvider>
          </SwitchingProvider>
        </GameLinksProvider>
      </LeaguesGateProvider>
    </PushPermissionProvider>
  );
}

const styles = StyleSheet.create({
  loadingContainer: {
    alignItems: 'center',
    backgroundColor: theme.colors.background,
    flex: 1,
    gap: theme.spacing.md,
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.xl,
  },
  publicDemo: {
    backgroundColor: theme.colors.background,
    flex: 1,
  },
  publicDemoStack: {
    flex: 1,
  },
});
