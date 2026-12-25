import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { BusinessMode, LocaleCode } from '../../../packages/core/src/types';
import { SUPPORTED_LOCALES } from '../../../packages/i18n/src';
import { RADII, SPACING, TYPOGRAPHY } from '../../../packages/ui/src/tokens';
import { PosButton } from '../src/components/PosButton';
import { useApp } from '../src/context/AppContext';

const MODES: readonly BusinessMode[] = [
  'retail',
  'supermarket',
  'restaurant',
  'cafe',
  'wholesale',
  'pharmacy',
  'service',
  'general',
];

export default function OnboardingScreen(): React.ReactElement {
  const router = useRouter();
  const { repo, locale, setLocale, colors, themeMode, setBusinessMode, markOnboarded, tr } = useApp();
  const [businessName, setBusinessName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [ownerPin, setOwnerPin] = useState('1234');
  const [mode, setMode] = useState<BusinessMode>('retail');
  const [error, setError] = useState('');

  const handleComplete = (): void => {
    try {
      setError('');
      repo.onboardBusiness({
        businessName: businessName || 'Demo Lanka Store',
        mode,
        language: locale,
        taxMode: 'exclusive',
        ownerName: ownerName || 'Owner',
        ownerUsername: 'owner',
        ownerPin,
        branchName: 'Main Branch',
        branchCode: 'MAIN',
        registerName: 'Register 1',
        deviceName: 'Mobile POS Device',
        platform: 'android',
      });
      setBusinessMode(mode);
      markOnboarded();
      router.replace('/(tabs)');
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('common.error'));
    }
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.title, { color: colors.textPrimary }]}>{tr('onboarding.title')}</Text>
        <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
          {tr('onboarding.noCloudRequired')}
        </Text>

        <Text style={[styles.label, { color: colors.textPrimary }]}>Language</Text>
        <View style={styles.row}>
          {SUPPORTED_LOCALES.map((item) => (
            <Pressable
              key={item.code}
              accessibilityRole="button"
              onPress={() => setLocale(item.code as LocaleCode)}
              style={[
                styles.chip,
                {
                  backgroundColor: locale === item.code ? colors.primary : colors.surface,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text style={{ color: locale === item.code ? colors.onPrimary : colors.textPrimary }}>
                {item.label}
              </Text>
            </Pressable>
          ))}
        </View>

        <Text style={[styles.label, { color: colors.textPrimary }]}>Business Name</Text>
        <TextInput
          value={businessName}
          onChangeText={setBusinessName}
          placeholder="e.g. Perera Super Mart"
          placeholderTextColor={colors.textSecondary}
          style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.textPrimary }]}
        />

        <Text style={[styles.label, { color: colors.textPrimary }]}>Owner Name</Text>
        <TextInput
          value={ownerName}
          onChangeText={setOwnerName}
          placeholder="Owner Name"
          placeholderTextColor={colors.textSecondary}
          style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.textPrimary }]}
        />

        <Text style={[styles.label, { color: colors.textPrimary }]}>Owner PIN (4–8 digits)</Text>
        <TextInput
          value={ownerPin}
          onChangeText={setOwnerPin}
          keyboardType="number-pad"
          secureTextEntry
          maxLength={8}
          style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.textPrimary }]}
        />

        <Text style={[styles.label, { color: colors.textPrimary }]}>Business Mode</Text>
        <View style={styles.row}>
          {MODES.map((m) => (
            <Pressable
              key={m}
              accessibilityRole="button"
              onPress={() => setMode(m)}
              style={[
                styles.chip,
                {
                  backgroundColor: mode === m ? colors.primary : colors.surface,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text style={{ color: mode === m ? colors.onPrimary : colors.textPrimary }}>{m}</Text>
            </Pressable>
          ))}
        </View>

        {error ? <Text style={[styles.error, { color: colors.danger }]}>{error}</Text> : null}

        <PosButton label={tr('common.confirm')} onPress={handleComplete} theme={themeMode} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { padding: SPACING.xl, gap: SPACING.md },
  title: { fontSize: TYPOGRAPHY.size.xxl, fontWeight: '700' },
  subtitle: { fontSize: TYPOGRAPHY.size.sm, marginBottom: SPACING.md },
  label: { fontSize: TYPOGRAPHY.size.sm, fontWeight: '600', marginTop: SPACING.sm },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm },
  chip: {
    minHeight: 44,
    paddingHorizontal: SPACING.md,
    borderRadius: RADII.md,
    borderWidth: 1,
    justifyContent: 'center',
  },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: RADII.md,
    paddingHorizontal: SPACING.md,
    fontSize: TYPOGRAPHY.size.md,
  },
  error: { fontSize: TYPOGRAPHY.size.sm, fontWeight: '600' },
});
