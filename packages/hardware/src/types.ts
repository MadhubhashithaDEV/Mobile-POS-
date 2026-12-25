/**
 * Hardware abstraction layer interfaces (Plan.md §3.3).
 * Platform-specific Android/iOS native adapters and mock test adapters both
 * implement these contracts.
 */

export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'error';
export type PermissionState = 'granted' | 'denied' | 'undetermined' | 'unsupported';

export interface HardwareDeviceDescriptor {
  id: string;
  name: string;
  transport: 'bluetooth_classic' | 'ble' | 'usb' | 'network' | 'internal' | 'mock';
  address?: string;
}

export interface PrinterCapabilityProfile {
  profileId: string;
  modelName: string;
  paperWidthMm: 80 | 58;
  charsPerLine: number;
  supportsCut: boolean;
  supportsCashDrawer: boolean;
  supportsQrCode: boolean;
  supportsBarcode: boolean;
  supportsBitmapRaster: boolean;
  /** Most budget ESC/POS printers lack native Sinhala/Tamil font tables and require raster rendering. */
  supportsNativeSinhalaTamil: boolean;
}

export interface BaseHardwareService {
  readonly serviceName: string;
  isAvailable(): Promise<boolean>;
  checkPermission(): Promise<PermissionState>;
  requestPermission(): Promise<PermissionState>;
  getConnectionState(): ConnectionState;
  disconnect(): Promise<void>;
}

export interface BluetoothService extends BaseHardwareService {
  scanDevices(timeoutMs?: number): Promise<HardwareDeviceDescriptor[]>;
  connect(deviceId: string): Promise<void>;
  getConnectedDevice(): HardwareDeviceDescriptor | null;
}

export interface PrinterService extends BaseHardwareService {
  getProfile(): PrinterCapabilityProfile;
  setProfile(profile: PrinterCapabilityProfile): void;
  printRaw(bytes: Uint8Array): Promise<{ bytesWritten: number }>;
  openCashDrawer(): Promise<void>;
}

export interface CameraScannerService extends BaseHardwareService {
  scanOnce(timeoutMs?: number): Promise<{ data: string; format: string } | null>;
}

export interface NfcService extends BaseHardwareService {
  /** Generic NFC tag read ONLY — NOT equivalent to certified EMV card acceptance (Plan.md §3.3). */
  readonly isBankCardAcceptanceCertified: boolean;
}

export interface TerminalChargeRequest {
  amountMinor: number;
  currency: string;
  reference: string;
  idempotencyKey: string;
}

export interface TerminalChargeResult {
  status: 'approved' | 'declined' | 'cancelled' | 'timeout' | 'offline_approved';
  providerTxnId?: string;
  authCode?: string;
  offlineApproval: boolean;
  message?: string;
}

export interface TerminalService extends BaseHardwareService {
  charge(request: TerminalChargeRequest): Promise<TerminalChargeResult>;
  refund(providerTxnId: string, amountMinor: number): Promise<TerminalChargeResult>;
  inquireStatus(reference: string): Promise<TerminalChargeResult>;
}
