import React from 'react';
import { Tabs } from 'expo-router';
import { useApp } from '../../src/context/AppContext';

export default function TabsLayout(): React.ReactElement {
  const { colors, tr } = useApp();
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.surface },
        headerTintColor: colors.textPrimary,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textSecondary,
      }}
    >
      <Tabs.Screen name="index" options={{ title: tr('nav.dashboard') }} />
      <Tabs.Screen name="pos" options={{ title: tr('nav.pos') }} />
      <Tabs.Screen name="inventory" options={{ title: tr('nav.inventory') }} />
      <Tabs.Screen name="finance" options={{ title: tr('nav.finance') }} />
      <Tabs.Screen name="more" options={{ title: tr('nav.settings') }} />
    </Tabs>
  );
}
