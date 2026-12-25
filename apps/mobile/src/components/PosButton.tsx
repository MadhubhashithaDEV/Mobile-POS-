import React from 'react';
import { Pressable, Text, StyleSheet, type ViewStyle } from 'react-native';
import { getThemeColors, RADII, SPACING, TOUCH_TARGET, TYPOGRAPHY } from '../../../../packages/ui/src/tokens';

interface PosButtonProps {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'danger';
  disabled?: boolean;
  theme?: 'light' | 'dark';
  style?: ViewStyle;
}

export function PosButton({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  theme = 'light',
  style,
}: PosButtonProps): React.ReactElement {
  const colors = getThemeColors(theme);
  const bg =
    variant === 'danger'
      ? colors.danger
      : variant === 'secondary'
        ? colors.surfaceElevated
        : colors.primary;
  const fg =
    variant === 'danger'
      ? colors.onDanger
      : variant === 'secondary'
        ? colors.textPrimary
        : colors.onPrimary;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        {
          backgroundColor: bg,
          borderColor: variant === 'secondary' ? colors.border : bg,
          opacity: disabled ? 0.5 : pressed ? 0.85 : 1,
        },
        style,
      ]}
    >
      <Text style={[styles.text, { color: fg }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: TOUCH_TARGET.androidMinDp,
    borderRadius: RADII.md,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
  },
  text: {
    fontSize: TYPOGRAPHY.size.md,
    fontWeight: '600',
  },
});
