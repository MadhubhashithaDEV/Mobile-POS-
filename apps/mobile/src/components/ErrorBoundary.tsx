import React from 'react';
import { Pressable, Text, View, StyleSheet } from 'react-native';
import { getThemeColors, RADII, SPACING, TYPOGRAPHY } from '../../../../packages/ui/src/tokens';

interface Props {
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<Props, State> {
  override state: State = { hasError: false, errorMessage: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, errorMessage: error.message || 'Unexpected application error' };
  }

  override render(): React.ReactNode {
    if (!this.state.hasError) return this.props.children;
    const colors = getThemeColors('light');
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <Text style={[styles.title, { color: colors.danger }]}>Something went wrong</Text>
        <Text style={[styles.message, { color: colors.textSecondary }]}>
          {this.state.errorMessage}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Retry"
          onPress={() => this.setState({ hasError: false, errorMessage: '' })}
          style={[styles.button, { backgroundColor: colors.primary }]}
        >
          <Text style={[styles.buttonText, { color: colors.onPrimary }]}>Try Again</Text>
        </Pressable>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: SPACING.xl },
  title: { fontSize: TYPOGRAPHY.size.xl, fontWeight: '700', marginBottom: SPACING.sm },
  message: { fontSize: TYPOGRAPHY.size.sm, textAlign: 'center', marginBottom: SPACING.xl },
  button: {
    minHeight: 48,
    minWidth: 140,
    borderRadius: RADII.md,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.xl,
  },
  buttonText: { fontSize: TYPOGRAPHY.size.md, fontWeight: '600' },
});
