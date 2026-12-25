/**
 * ESC/POS 80mm thermal command builder (Plan.md §3.3).
 * Produces raw Uint8Array bytes driven by a PrinterCapabilityProfile rather than
 * assuming every thermal printer supports every ESC/POS command identically.
 */

import { encodeUtf8 } from '../../core/src/security';
import type { PrinterCapabilityProfile } from './types';

export const DEFAULT_80MM_PROFILE: PrinterCapabilityProfile = {
  profileId: 'generic-escpos-80mm',
  modelName: 'Generic 80mm ESC/POS Thermal',
  paperWidthMm: 80,
  charsPerLine: 48,
  supportsCut: true,
  supportsCashDrawer: true,
  supportsQrCode: true,
  supportsBarcode: true,
  supportsBitmapRaster: true,
  supportsNativeSinhalaTamil: false,
};

export const COMPACT_80MM_42COL_PROFILE: PrinterCapabilityProfile = {
  ...DEFAULT_80MM_PROFILE,
  profileId: 'generic-escpos-80mm-42',
  modelName: '80mm ESC/POS Thermal (42 col)',
  charsPerLine: 42,
};

export class EscPosBuilder {
  private readonly chunks: number[] = [];

  constructor(private readonly profile: PrinterCapabilityProfile = DEFAULT_80MM_PROFILE) {}

  private push(...bytes: number[]): this {
    this.chunks.push(...bytes);
    return this;
  }

  /** ESC @ — Initialize printer */
  init(): this {
    return this.push(0x1b, 0x40);
  }

  /** ESC a n — Align: 0=left, 1=center, 2=right */
  align(mode: 'left' | 'center' | 'right'): this {
    const n = mode === 'center' ? 1 : mode === 'right' ? 2 : 0;
    return this.push(0x1b, 0x61, n);
  }

  /** ESC E n — Bold on/off */
  bold(enabled: boolean): this {
    return this.push(0x1b, 0x45, enabled ? 1 : 0);
  }

  /** GS ! n — Text size multiplier (1 = normal, 2 = double) */
  textSize(width: 1 | 2 = 1, height: 1 | 2 = 1): this {
    const n = ((width - 1) << 4) | (height - 1);
    return this.push(0x1d, 0x21, n);
  }

  /** Encodes ASCII/UTF-8 text line followed by LF. */
  textLine(text: string): this {
    const bytes = encodeUtf8(text);
    for (const b of bytes) this.chunks.push(b);
    return this.push(0x0a);
  }

  /** Two-column row padded to profile.charsPerLine. */
  keyValueLine(left: string, right: string): this {
    const width = this.profile.charsPerLine;
    const maxLeft = Math.max(0, width - right.length - 1);
    const trimmedLeft = left.length > maxLeft ? left.slice(0, maxLeft) : left;
    const spaces = Math.max(1, width - trimmedLeft.length - right.length);
    return this.textLine(`${trimmedLeft}${' '.repeat(spaces)}${right}`);
  }

  divider(char: string = '-'): this {
    return this.textLine(char.repeat(this.profile.charsPerLine));
  }

  feed(lines: number = 2): this {
    return this.push(0x1b, 0x64, Math.max(1, Math.min(10, lines)));
  }

  /** GS ( k — QR code print (skipped safely if printer profile does not support QR). */
  qrCode(data: string, moduleSize: number = 6): this {
    if (!this.profile.supportsQrCode || !data) return this;
    const payload = encodeUtf8(data);
    const len = payload.length + 3;
    const pL = len & 0xff;
    const pH = (len >> 8) & 0xff;
    // Select model 2
    this.push(0x1d, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00);
    // Module size
    this.push(0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, Math.max(3, Math.min(10, moduleSize)));
    // Error correction M
    this.push(0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31);
    // Store data
    this.push(0x1d, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30);
    for (const b of payload) this.chunks.push(b);
    // Print
    this.push(0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30);
    return this;
  }

  /** GS V 66 0 — Partial paper cut where supported. */
  cut(): this {
    if (!this.profile.supportsCut) return this;
    return this.push(0x1d, 0x56, 0x42, 0x00);
  }

  /** ESC p 0 25 250 — Cash drawer pulse where supported. */
  cashDrawerPulse(): this {
    if (!this.profile.supportsCashDrawer) return this;
    return this.push(0x1b, 0x70, 0x00, 0x19, 0xfa);
  }

  build(): Uint8Array {
    return new Uint8Array(this.chunks);
  }
}
