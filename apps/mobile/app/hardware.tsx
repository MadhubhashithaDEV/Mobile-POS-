import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { DEFAULT_80MM_PROFILE, EscPosBuilder } from '../../../packages/hardware/src/escpos';
import { MockBluetoothService, MockPrinterService } from '../../../packages/hardware/src/mocks';
import { RADII, SPACING, TYPOGRAPHY } from '../../../packages/ui/src/tokens';
import { PosButton } from '../src/components/PosButton';
import { useApp } from '../src/context/AppContext';

export default function HardwareScreen(): React.ReactElement {
  const { colors, themeMode } = useApp();
  const [status, setStatus] = useState('No printer connected (Mock adapter ready)');

  const runTestPrint = async (): Promise<void> => {
    const bt = new MockBluetoothService();
    const devices = await bt.scanDevices();
    if (devices[0]) await bt.connect(devices[0].id);
    const printer = new MockPrinterService();
    const bytes = new EscPosBuilder(DEFAULT_80MM_PROFILE)
      .init()
      .align('center')
      .bold(true)
      .textLine('SriLanka POS — Test Print')
      .bold(false)
      .divider()
      .textLine('80mm ESC/POS Profile OK')
      .feed(3)
      .cut()
      .build();
    const res = await printer.printRaw(bytes);
    setStatus(`Test print sent (${res.bytesWritten} bytes) to ${devices[0]?.name ?? 'mock'}`);
  };

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>
      <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Text style={[styles.title, { color: colors.textPrimary }]}>80mm Bluetooth Printer</Text>
        <Text style={{ color: colors.textSecondary }}>{status}</Text>
      </View>
      <PosButton label="Run Mock Test Print" onPress={() => { void runTestPrint(); }} theme={themeMode} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: SPACING.lg, gap: SPACING.md },
  card: { padding: SPACING.lg, borderRadius: RADII.md, borderWidth: 1, gap: SPACING.xs },
  title: { fontSize: TYPOGRAPHY.size.lg, fontWeight: '700' },
});
