import { useRouter } from 'expo-router';
import { Platform, type StyleProp, type ViewStyle } from 'react-native';

import { publicDemoCredentials } from '../lib/publicDemo';
import { SecondaryButton } from './SecondaryButton';

export const TRY_DEMO_LABEL = 'Try the demo';
export const TRY_DEMO_CAPTION = 'See a sample game day without creating an account.';

/** Welcome and Sign in. Renders nothing unless the public web demo is configured. */
export function TryDemoButton({ style }: { style?: StyleProp<ViewStyle> }) {
  const router = useRouter();
  if (publicDemoCredentials(Platform.OS) === null) return null;
  return (
    <SecondaryButton
      caption={TRY_DEMO_CAPTION}
      label={TRY_DEMO_LABEL}
      onPress={() => router.push('/demo')}
      style={style}
    />
  );
}
