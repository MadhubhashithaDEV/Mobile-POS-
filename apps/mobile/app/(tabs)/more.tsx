import React from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { SPACING } from '../../../../packages/ui/src/tokens';
import { PosButton } from '../../src/components/PosButton';
import { useApp } from '../../src/context/AppContext';

export default function MoreScreen(): React.ReactElement {
  const router = useRouter();
  const { colors, themeMode, tr } = useApp();

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>
      <PosButton label={tr('nav.reports')} variant="secondary" onPress={() => router.push('/reports')} theme={themeMode} />
      <PosButton label={tr('nav.purchasing')} variant="secondary" onPress={() => router.push('/purchasing')} theme={themeMode} />
      <PosButton label={tr('nav.employees')} variant="secondary" onPress={() => router.push('/employees')} theme={themeMode} />
      <PosButton label={tr('nav.hardware')} variant="secondary" onPress={() => router.push('/hardware')} theme={themeMode} />
      <PosButton label={tr('nav.settings')} variant="secondary" onPress={() => router.push('/settings')} theme={themeMode} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: SPACING.lg, gap: SPACING.md },
});
