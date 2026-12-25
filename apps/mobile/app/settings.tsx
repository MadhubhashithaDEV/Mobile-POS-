import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SUPPORTED_LOCALES } from '../../../packages/i18n/src';
import { RADII, SPACING, TYPOGRAPHY } from '../../../packages/ui/src/tokens';
import { PosButton } from '../src/components/PosButton';
import { useApp } from '../src/context/AppContext';

export default function SettingsScreen(): React.ReactElement {
  const { locale, setLocale, themeMode, setThemeMode, colors } = useApp();

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>
      <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Text style={[styles.title, { color: colors.textPrimary }]}>Language (EN / SI / TA)</Text>
        {SUPPORTED_LOCALES.map((item) => (
          <PosButton
            key={item.code}
            label={`${item.label}${locale === item.code ? ' ✓' : ''}`}
            variant={locale === item.code ? 'primary' : 'secondary'}
            onPress={() => setLocale(item.code)}
            theme={themeMode}
          />
        ))}
      </View>

      <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Text style={[styles.title, { color: colors.textPrimary }]}>Appearance</Text>
        <PosButton
          label={`Switch to ${themeMode === 'light' ? 'Dark' : 'Light'} Mode`}
          variant="secondary"
          onPress={() => setThemeMode(themeMode === 'light' ? 'dark' : 'light')}
          theme={themeMode}
        />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: SPACING.lg, gap: SPACING.md },
  card: { padding: SPACING.lg, borderRadius: RADII.md, borderWidth: 1, gap: SPACING.sm },
  title: { fontSize: TYPOGRAPHY.size.lg, fontWeight: '700' },
});
