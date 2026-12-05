import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { alertAsync } from '../lib/confirm';
import {
  DEMO_SIGN_OUT_ERROR,
  signOutOfPublicDemo,
  type AuthEntryHref,
} from '../lib/publicDemoSession';
import { theme } from '../lib/theme';
import { TextButton } from './TextButton';

export const PUBLIC_DEMO_BAR_TEXT =
  "You're exploring a demo account. Changes are turned off so the sample game stays in place.";

/**
 * Top of every signed-in screen while the public web demo is signed in, so it is never mistaken
 * for a real account. "Sign up" and "Exit demo" end only this browser's demo session; the root
 * layout then opens Sign up or Welcome.
 */
export function PublicDemoBar() {
  const [leaving, setLeaving] = useState(false);

  const leave = (next: AuthEntryHref) => {
    setLeaving(true);
    void signOutOfPublicDemo(next).then((ok) => {
      if (ok) return;
      setLeaving(false);
      void alertAsync('Still in the demo', DEMO_SIGN_OUT_ERROR);
    });
  };

  return (
    <View accessibilityRole="summary" style={styles.bar}>
      <Text style={styles.label}>{PUBLIC_DEMO_BAR_TEXT}</Text>
      <View style={styles.actions}>
        <TextButton
          disabled={leaving}
          label="Sign up"
          labelStyle={styles.actionLabel}
          onPress={() => leave('/(auth)/sign-up')}
          size="smallStrong"
        />
        <TextButton
          disabled={leaving}
          label="Exit demo"
          labelStyle={styles.actionLabel}
          onPress={() => leave('/(auth)/welcome')}
          size="smallStrong"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  actionLabel: {
    color: theme.colors.onAccent,
  },
  actions: {
    flexDirection: 'row',
    gap: theme.spacing.lg,
  },
  bar: {
    alignItems: 'center',
    backgroundColor: theme.colors.accent,
    columnGap: theme.spacing.lg,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.sm,
    rowGap: theme.spacing.xs,
  },
  label: {
    color: theme.colors.onAccent,
    flexShrink: 1,
    fontSize: theme.type.small.size,
    fontWeight: theme.type.smallStrong.weight,
  },
});
