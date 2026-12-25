import React from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type KeyboardTypeOptions,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  RADII,
  SPACING,
  TOUCH_TARGET,
  TYPOGRAPHY,
  type ThemeColors,
} from '../../../../packages/ui/src/tokens';

/** Surface card with crisp border separation in both light and dark modes. */
export function PosCard({
  colors,
  style,
  children,
}: {
  colors: ThemeColors;
  style?: ViewStyle;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.surface, borderColor: colors.border },
        style,
      ]}
    >
      {children}
    </View>
  );
}

/** Accessible labeled input with inline error messaging. */
export function PosInput({
  label,
  value,
  onChangeText,
  placeholder,
  colors,
  error,
  keyboardType,
  autoCapitalize,
  maxLength,
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  colors: ThemeColors;
  error?: string;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  maxLength?: number;
}): React.ReactElement {
  return (
    <View style={styles.fieldGroup}>
      <Text style={[styles.fieldLabel, { color: colors.textPrimary }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        accessibilityState={{ disabled: false }}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.textSecondary}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize}
        maxLength={maxLength}
        style={[
          styles.input,
          {
            backgroundColor: colors.surfaceElevated,
            borderColor: error ? colors.danger : colors.border,
            color: colors.textPrimary,
          },
        ]}
      />
      {error ? (
        <Text
          accessibilityRole="alert"
          style={[styles.fieldError, { color: colors.danger }]}
        >
          {error}
        </Text>
      ) : null}
    </View>
  );
}

/** Status badge pairing color with explicit text label (never color alone). */
export function StatusBadge({
  label,
  tone,
  colors,
}: {
  label: string;
  tone: 'success' | 'warning' | 'danger' | 'neutral';
  colors: ThemeColors;
}): React.ReactElement {
  const bg =
    tone === 'success'
      ? colors.success
      : tone === 'warning'
        ? colors.warning
        : tone === 'danger'
          ? colors.danger
          : colors.surfaceElevated;
  const fg =
    tone === 'success'
      ? colors.onSuccess
      : tone === 'warning'
        ? colors.onWarning
        : tone === 'danger'
          ? colors.onDanger
          : colors.textSecondary;

  return (
    <View
      accessibilityRole="text"
      style={[
        styles.badge,
        {
          backgroundColor: bg,
          borderColor: tone === 'neutral' ? colors.border : bg,
        },
      ]}
    >
      <Text style={[styles.badgeText, { color: fg }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

/** Filter chip with >=48dp touch target and non-shifting pressed feedback. */
export function FilterChip({
  label,
  selected,
  onPress,
  colors,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  colors: ThemeColors;
}): React.ReactElement {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        {
          backgroundColor: selected ? colors.primary : colors.surface,
          borderColor: selected ? colors.primary : colors.border,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      <Text
        style={[
          styles.chipText,
          { color: selected ? colors.onPrimary : colors.textPrimary },
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** Segmented tab control with explicit tab semantics and stable press bounds. */
export function SegmentedControl<T extends string>({
  items,
  value,
  onChange,
  colors,
}: {
  items: readonly { key: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
  colors: ThemeColors;
}): React.ReactElement {
  return (
    <View
      accessibilityRole="tablist"
      style={[
        styles.segmentTrack,
        { backgroundColor: colors.surface, borderColor: colors.border },
      ]}
    >
      {items.map((item) => {
        const active = item.key === value;
        return (
          <Pressable
            key={item.key}
            accessibilityRole="tab"
            accessibilityLabel={item.label}
            accessibilityState={{ selected: active }}
            onPress={() => onChange(item.key)}
            style={({ pressed }) => [
              styles.segmentItem,
              {
                backgroundColor: active ? colors.primary : 'transparent',
                opacity: pressed ? 0.85 : 1,
              },
            ]}
          >
            <Text
              style={[
                styles.segmentLabel,
                { color: active ? colors.onPrimary : colors.textPrimary },
              ]}
              numberOfLines={1}
            >
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Multi-error summary block displayed on failed form submit. */
export function ErrorSummary({
  title,
  errors,
  colors,
}: {
  title: string;
  errors: readonly string[];
  colors: ThemeColors;
}): React.ReactElement | null {
  if (errors.length === 0) return null;
  return (
    <View
      accessibilityRole="alert"
      style={[
        styles.errorSummary,
        { borderColor: colors.danger, backgroundColor: colors.surfaceElevated },
      ]}
    >
      <Text style={[styles.errorSummaryTitle, { color: colors.danger }]}>{title}</Text>
      {errors.map((err, idx) => (
        <Text key={idx} style={[styles.errorSummaryItem, { color: colors.textPrimary }]}>
          • {err}
        </Text>
      ))}
    </View>
  );
}

/** Accessible sheet modal with measured scrim & safe-area padding. */
export function SheetModal({
  visible,
  title,
  onClose,
  colors,
  children,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  colors: ThemeColors;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={[styles.scrim, { backgroundColor: colors.scrim }]}>
        <SafeAreaView
          edges={['bottom']}
          style={[
            styles.sheet,
            { backgroundColor: colors.background, borderColor: colors.border },
          ]}
        >
          <View style={[styles.sheetHeader, { borderBottomColor: colors.border }]}>
            <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>{title}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close dialog"
              onPress={onClose}
              style={({ pressed }) => [
                styles.closeButton,
                { borderColor: colors.border, opacity: pressed ? 0.75 : 1 },
              ]}
            >
              <Text style={[styles.closeButtonText, { color: colors.textPrimary }]}>X</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.sheetBody}>{children}</ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

export function EmptyState({
  message,
  colors,
}: {
  message: string;
  colors: ThemeColors;
}): React.ReactElement {
  return (
    <View
      style={[
        styles.emptyBox,
        { backgroundColor: colors.surface, borderColor: colors.border },
      ]}
    >
      <Text style={[styles.emptyText, { color: colors.textSecondary }]}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: RADII.lg,
    borderWidth: 1,
    padding: SPACING.lg,
    gap: SPACING.xs,
  },
  fieldGroup: { gap: SPACING.xs },
  fieldLabel: { fontSize: TYPOGRAPHY.size.sm, fontWeight: '600' },
  input: {
    minHeight: TOUCH_TARGET.androidMinDp,
    borderWidth: 1,
    borderRadius: RADII.md,
    paddingHorizontal: SPACING.md,
    fontSize: TYPOGRAPHY.size.md,
  },
  fieldError: { fontSize: TYPOGRAPHY.size.xs, fontWeight: '600' },
  badge: {
    alignSelf: 'flex-start',
    borderRadius: RADII.full,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs,
  },
  badgeText: { fontSize: TYPOGRAPHY.size.xs, fontWeight: '700' },
  chip: {
    minHeight: TOUCH_TARGET.androidMinDp,
    borderRadius: RADII.full,
    borderWidth: 1,
    paddingHorizontal: SPACING.lg,
    justifyContent: 'center',
    alignItems: 'center',
  },
  chipText: { fontSize: TYPOGRAPHY.size.sm, fontWeight: '600' },
  segmentTrack: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: RADII.md,
    padding: SPACING.xs,
    gap: SPACING.xs,
  },
  segmentItem: {
    flex: 1,
    minHeight: TOUCH_TARGET.iosMinPt,
    borderRadius: RADII.sm,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.sm,
  },
  segmentLabel: { fontSize: TYPOGRAPHY.size.sm, fontWeight: '600' },
  errorSummary: {
    borderWidth: 1,
    borderRadius: RADII.md,
    padding: SPACING.md,
    gap: SPACING.xs,
  },
  errorSummaryTitle: { fontSize: TYPOGRAPHY.size.sm, fontWeight: '700' },
  errorSummaryItem: { fontSize: TYPOGRAPHY.size.xs },
  scrim: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    maxHeight: '90%',
    borderTopLeftRadius: RADII.xl,
    borderTopRightRadius: RADII.xl,
    borderWidth: 1,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderBottomWidth: 1,
  },
  sheetTitle: { fontSize: TYPOGRAPHY.size.lg, fontWeight: '700', flex: 1 },
  closeButton: {
    minWidth: TOUCH_TARGET.androidMinDp,
    minHeight: TOUCH_TARGET.androidMinDp,
    borderRadius: RADII.md,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  closeButtonText: { fontSize: TYPOGRAPHY.size.md, fontWeight: '700' },
  sheetBody: { padding: SPACING.lg, gap: SPACING.md },
  emptyBox: {
    borderRadius: RADII.lg,
    borderWidth: 1,
    padding: SPACING.xl,
    alignItems: 'center',
  },
  emptyText: { fontSize: TYPOGRAPHY.size.sm, textAlign: 'center' },
});
