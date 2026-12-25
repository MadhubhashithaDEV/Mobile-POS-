import React from 'react';
import { Redirect } from 'expo-router';
import { useApp } from '../src/context/AppContext';

export default function EntryGate(): React.ReactElement {
  const { isOnboarded } = useApp();
  return <Redirect href={isOnboarded ? '/(tabs)' : '/onboarding'} />;
}
