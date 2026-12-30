import React from 'react';
import { Stack } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ErrorBoundary } from '../src/components/ErrorBoundary';
import { AppProvider } from '../src/context/AppContext';

export default function RootLayout(): React.ReactElement {
  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <AppProvider>
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Screen name="index" />
            <Stack.Screen name="onboarding" />
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="scanner" options={{ presentation: 'modal', title: 'Scan Barcode' }} />
            <Stack.Screen name="receipt" options={{ presentation: 'modal', title: 'Receipt' }} />
            <Stack.Screen name="hardware" options={{ title: 'Hardware & Printers' }} />
            <Stack.Screen name="purchasing" options={{ headerShown: true, title: 'Purchasing' }} />
            <Stack.Screen name="reports" options={{ headerShown: true, title: 'Reports & Analytics' }} />
            <Stack.Screen name="employees" options={{ headerShown: true, title: 'Employees' }} />
            <Stack.Screen name="settings" options={{ title: 'Settings' }} />
          </Stack>
        </AppProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}
