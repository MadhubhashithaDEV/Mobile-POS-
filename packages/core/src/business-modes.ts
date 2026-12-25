/**
 * Configurable product operating modes (Plan.md §2 & §6.1).
 * One unified app serving 8 Sri Lankan business types.
 */

import type { BusinessMode } from './types';

export type AppModuleKey =
  | 'pos'
  | 'inventory'
  | 'finance'
  | 'customers'
  | 'purchasing'
  | 'reports'
  | 'restaurant'
  | 'weighed_goods'
  | 'pharmacy_batches'
  | 'wholesale_pricing'
  | 'services'
  | 'employees'
  | 'hardware'
  | 'settings';

export interface BusinessModeDefinition {
  mode: BusinessMode;
  labelKey: string;
  enabledModules: readonly AppModuleKey[];
}

export const BUSINESS_MODE_DEFINITIONS: Readonly<Record<BusinessMode, BusinessModeDefinition>> = {
  retail: {
    mode: 'retail',
    labelKey: 'mode.retail',
    enabledModules: [
      'pos',
      'inventory',
      'finance',
      'customers',
      'purchasing',
      'reports',
      'employees',
      'hardware',
      'settings',
    ],
  },
  supermarket: {
    mode: 'supermarket',
    labelKey: 'mode.supermarket',
    enabledModules: [
      'pos',
      'inventory',
      'weighed_goods',
      'finance',
      'customers',
      'purchasing',
      'reports',
      'employees',
      'hardware',
      'settings',
    ],
  },
  restaurant: {
    mode: 'restaurant',
    labelKey: 'mode.restaurant',
    enabledModules: [
      'pos',
      'restaurant',
      'inventory',
      'finance',
      'customers',
      'purchasing',
      'reports',
      'employees',
      'hardware',
      'settings',
    ],
  },
  cafe: {
    mode: 'cafe',
    labelKey: 'mode.cafe',
    enabledModules: [
      'pos',
      'restaurant',
      'inventory',
      'finance',
      'customers',
      'purchasing',
      'reports',
      'employees',
      'hardware',
      'settings',
    ],
  },
  wholesale: {
    mode: 'wholesale',
    labelKey: 'mode.wholesale',
    enabledModules: [
      'pos',
      'inventory',
      'wholesale_pricing',
      'finance',
      'customers',
      'purchasing',
      'reports',
      'employees',
      'hardware',
      'settings',
    ],
  },
  pharmacy: {
    mode: 'pharmacy',
    labelKey: 'mode.pharmacy',
    enabledModules: [
      'pos',
      'inventory',
      'pharmacy_batches',
      'finance',
      'customers',
      'purchasing',
      'reports',
      'employees',
      'hardware',
      'settings',
    ],
  },
  service: {
    mode: 'service',
    labelKey: 'mode.service',
    enabledModules: [
      'pos',
      'services',
      'finance',
      'customers',
      'reports',
      'employees',
      'hardware',
      'settings',
    ],
  },
  general: {
    mode: 'general',
    labelKey: 'mode.general',
    enabledModules: [
      'pos',
      'inventory',
      'finance',
      'customers',
      'purchasing',
      'reports',
      'employees',
      'hardware',
      'settings',
    ],
  },
};

export function isModuleEnabled(
  mode: BusinessMode,
  moduleKey: AppModuleKey,
  overrides?: readonly AppModuleKey[]
): boolean {
  if (overrides?.includes(moduleKey)) return true;
  return BUSINESS_MODE_DEFINITIONS[mode].enabledModules.includes(moduleKey);
}
