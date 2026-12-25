import React, { createContext, useContext, useMemo, useRef, useState } from 'react';
import type { BusinessMode, LocaleCode } from '../../../../packages/core/src/types';
import { PosRepository } from '../../../../packages/db/src/repository';
import { t, type TranslationKey } from '../../../../packages/i18n/src';
import { getThemeColors, type ThemeColors } from '../../../../packages/ui/src/tokens';

interface AppContextValue {
  repo: PosRepository;
  locale: LocaleCode;
  setLocale: (locale: LocaleCode) => void;
  themeMode: 'light' | 'dark';
  setThemeMode: (mode: 'light' | 'dark') => void;
  colors: ThemeColors;
  businessMode: BusinessMode;
  setBusinessMode: (mode: BusinessMode) => void;
  isOnboarded: boolean;
  markOnboarded: () => void;
  tr: (key: TranslationKey) => string;
  version: number;
  bumpVersion: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const repoRef = useRef(new PosRepository());
  const [locale, setLocale] = useState<LocaleCode>('en');
  const [themeMode, setThemeMode] = useState<'light' | 'dark'>('light');
  const [businessMode, setBusinessMode] = useState<BusinessMode>('retail');
  const [isOnboarded, setIsOnboarded] = useState(false);
  const [version, setVersion] = useState(0);

  const value = useMemo<AppContextValue>(
    () => ({
      repo: repoRef.current,
      locale,
      setLocale,
      themeMode,
      setThemeMode,
      colors: getThemeColors(themeMode),
      businessMode,
      setBusinessMode,
      isOnboarded,
      markOnboarded: () => setIsOnboarded(true),
      tr: (key: TranslationKey) => t(key, locale),
      version,
      bumpVersion: () => setVersion((v) => v + 1),
    }),
    [locale, themeMode, businessMode, isOnboarded, version]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}
