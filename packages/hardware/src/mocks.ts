/**
 * Mock hardware adapters for automated tests & offline development, plus a
 * resilient PrintJobQueue with retry and duplicate-reprint tracking.
 */

import { generateUuid, nowIso } from '../../core/src/uuid';
import { DEFAULT_80MM_PROFILE } from './escpos';
import type {
  BluetoothService,
  CameraScannerService,
  ConnectionState,
  HardwareDeviceDescriptor,
  NfcService,
  PermissionState,
  PrinterCapabilityProfile,
  PrinterService,
  TerminalChargeRequest,
  TerminalChargeResult,
  TerminalService,
} from './types';

export class MockBluetoothService implements BluetoothService {
  readonly serviceName = 'MockBluetoothService';
  private state: ConnectionState = 'disconnected';
  private connected: HardwareDeviceDescriptor | null = null;

  constructor(
    private readonly mockDevices: HardwareDeviceDescriptor[] = [
      { id: 'bt-printer-01', name: 'Xprinter XP-Q800 (80mm)', transport: 'mock', address: '00:11:22:33:44:55' },
    ]
  ) {}

  async isAvailable(): Promise<boolean> { return true; }
  async checkPermission(): Promise<PermissionState> { return 'granted'; }
  async requestPermission(): Promise<PermissionState> { return 'granted'; }
  getConnectionState(): ConnectionState { return this.state; }
  async scanDevices(): Promise<HardwareDeviceDescriptor[]> { return [...this.mockDevices]; }
  async connect(deviceId: string): Promise<void> {
    const dev = this.mockDevices.find((d) => d.id === deviceId);
    if (!dev) throw new Error(`Device not found: ${deviceId}`);
    this.connected = dev;
    this.state = 'connected';
  }
  getConnectedDevice(): HardwareDeviceDescriptor | null { return this.connected; }
  async disconnect(): Promise<void> {
    this.connected = null;
    this.state = 'disconnected';
  }
}

export class MockPrinterService implements PrinterService {
  readonly serviceName = 'MockPrinterService';
  private profile: PrinterCapabilityProfile = DEFAULT_80MM_PROFILE;
  public readonly printedJobs: Uint8Array[] = [];
  public cashDrawerOpens = 0;
  public failNextPrint = false;

  async isAvailable(): Promise<boolean> { return true; }
  async checkPermission(): Promise<PermissionState> { return 'granted'; }
  async requestPermission(): Promise<PermissionState> { return 'granted'; }
  getConnectionState(): ConnectionState { return 'connected'; }
  async disconnect(): Promise<void> {}
  getProfile(): PrinterCapabilityProfile { return this.profile; }
  setProfile(profile: PrinterCapabilityProfile): void { this.profile = profile; }

  async printRaw(bytes: Uint8Array): Promise<{ bytesWritten: number }> {
    if (this.failNextPrint) {
      this.failNextPrint = false;
      throw new Error('Mock printer offline / paper out');
    }
    this.printedJobs.push(bytes);
    return { bytesWritten: bytes.byteLength };
  }

  async openCashDrawer(): Promise<void> {
    this.cashDrawerOpens += 1;
  }
}

export class MockCameraScannerService implements CameraScannerService {
  readonly serviceName = 'MockCameraScannerService';
  public nextScan: { data: string; format: string } | null = null;
  async isAvailable(): Promise<boolean> { return true; }
  async checkPermission(): Promise<PermissionState> { return 'granted'; }
  async requestPermission(): Promise<PermissionState> { return 'granted'; }
  getConnectionState(): ConnectionState { return 'connected'; }
  async disconnect(): Promise<void> {}
  async scanOnce(): Promise<{ data: string; format: string } | null> { return this.nextScan; }
}

export class MockNfcService implements NfcService {
  readonly serviceName = 'MockNfcService';
  /** Plan.md §3.3: Generic NFC access is never bank-card acceptance. */
  readonly isBankCardAcceptanceCertified = false;
  async isAvailable(): Promise<boolean> { return true; }
  async checkPermission(): Promise<PermissionState> { return 'granted'; }
  async requestPermission(): Promise<PermissionState> { return 'granted'; }
  getConnectionState(): ConnectionState { return 'connected'; }
  async disconnect(): Promise<void> {}
}

export class MockTerminalService implements TerminalService {
  readonly serviceName = 'MockTerminalService';
  public nextStatus: TerminalChargeResult['status'] = 'approved';
  async isAvailable(): Promise<boolean> { return true; }
  async checkPermission(): Promise<PermissionState> { return 'granted'; }
  async requestPermission(): Promise<PermissionState> { return 'granted'; }
  getConnectionState(): ConnectionState { return 'connected'; }
  async disconnect(): Promise<void> {}
  async charge(request: TerminalChargeRequest): Promise<TerminalChargeResult> {
    return {
      status: this.nextStatus,
      providerTxnId: `mock-txn-${request.reference}`,
      authCode: this.nextStatus === 'approved' || this.nextStatus === 'offline_approved' ? 'AUTH01' : undefined,
      offlineApproval: this.nextStatus === 'offline_approved',
    };
  }
  async refund(providerTxnId: string): Promise<TerminalChargeResult> {
    return { status: 'approved', providerTxnId, offlineApproval: false };
  }
  async inquireStatus(reference: string): Promise<TerminalChargeResult> {
    return { status: this.nextStatus, providerTxnId: `mock-txn-${reference}`, offlineApproval: false };
  }
}

export interface PrintJob {
  id: string;
  receiptNo: string;
  payload: Uint8Array;
  status: 'queued' | 'printed' | 'failed';
  attempts: number;
  lastError?: string;
  isReprint: boolean;
  createdAt: string;
}

export class PrintJobQueue {
  private readonly jobs: PrintJob[] = [];

  constructor(private readonly printer: PrinterService) {}

  enqueue(receiptNo: string, payload: Uint8Array, isReprint: boolean = false): PrintJob {
    const job: PrintJob = {
      id: generateUuid(),
      receiptNo,
      payload,
      status: 'queued',
      attempts: 0,
      isReprint,
      createdAt: nowIso(),
    };
    this.jobs.push(job);
    return job;
  }

  async processPending(): Promise<{ printed: number; failed: number }> {
    let printed = 0;
    let failed = 0;
    for (const job of this.jobs) {
      if (job.status === 'printed') continue;
      job.attempts += 1;
      try {
        await this.printer.printRaw(job.payload);
        job.status = 'printed';
        job.lastError = undefined;
        printed += 1;
      } catch (err) {
        job.status = 'failed';
        job.lastError = err instanceof Error ? err.message : String(err);
        failed += 1;
      }
    }
    return { printed, failed };
  }

  getJobs(): readonly PrintJob[] {
    return this.jobs;
  }
}
