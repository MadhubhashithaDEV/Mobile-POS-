import React, { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { RADII, SPACING, TYPOGRAPHY } from '../../../packages/ui/src/tokens';
import { PosButton } from '../src/components/PosButton';
import { useApp } from '../src/context/AppContext';

export default function ScannerModal(): React.ReactElement {
  const router = useRouter();
  const { repo, colors, themeMode, bumpVersion } = useApp();
  const [manualBarcode, setManualBarcode] = useState('');
  const [error, setError] = useState('');

  const handleAdd = (): void => {
    const product = repo.findProductByBarcode(manualBarcode);
    if (!product) {
      setError(`No product found for barcode: ${manualBarcode}`);
      return;
    }
    const cart = repo.getActiveCart();
    const existing = cart.find((l) => l.productId === product.id);
    repo.setActiveCart(
      existing
        ? cart.map((l) =>
            l.productId === product.id ? { ...l, quantityScaled: l.quantityScaled + 1000 } : l
          )
        : [...cart, { productId: product.id, quantityScaled: 1000 }]
    );
    bumpVersion();
    router.back();
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Text style={[styles.title, { color: colors.textPrimary }]}>Barcode Scanner</Text>
      <Text style={{ color: colors.textSecondary }}>
        Camera scanner activates via expo-camera on native dev builds. Enter barcode manually below:
      </Text>
      <TextInput
        value={manualBarcode}
        onChangeText={setManualBarcode}
        placeholder="EAN-13 / QR value"
        placeholderTextColor={colors.textSecondary}
        style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.textPrimary }]}
      />
      {error ? <Text style={{ color: colors.danger }}>{error}</Text> : null}
      <PosButton label="Find & Add Product" onPress={handleAdd} theme={themeMode} />
      <PosButton label="Close" variant="secondary" onPress={() => router.back()} theme={themeMode} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: SPACING.xl, gap: SPACING.md, justifyContent: 'center' },
  title: { fontSize: TYPOGRAPHY.size.xl, fontWeight: '700' },
  input: { minHeight: 48, borderWidth: 1, borderRadius: RADII.md, paddingHorizontal: SPACING.md },
});
