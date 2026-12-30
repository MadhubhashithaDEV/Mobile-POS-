# Release Readiness & External Sign-Off Checklist (M12.5 – M12.7)

All software-implementable milestones (`M1`–`M12.4`) are complete and verified (`52/52` tests passing across `40` suites). Complete the external gates below before production release.

## M12.5 — Security Pen-Test & Sri Lanka Compliance Sign-Off (`[!]`)
- [ ] Independent penetration test on device storage, PIN lockout (`5` failed attempts), and encrypted backup envelope (`createPassphraseBackupCrypto`).
- [ ] SQLCipher / database key-recovery verification on Android Keystore & iOS Keychain.
- [ ] **CBSL & LANKAQR:** Acquirer certification for live dynamic QR settlement (`LankaQrProvider` webhook/poll verification; screenshot-only confirmation disabled).
- [ ] **PCI DSS Scope:** Confirm `NfcService.isBankCardAcceptanceCertified` remains `false` unless a certified acquirer SoftPOS SDK is integrated.
- [ ] **IRD Tax Rules:** Verify VAT/SSCL inclusive & exclusive tax rates and receipt tax breakdowns with business accountant.
- [ ] **PDPA Gazette (incl. 1 Jan 2027 provisions):** Confirm customer consent, local-only data retention, and log redaction (`Logger` redacts PINs/tokens).

## M12.6 — Physical Android & iOS QA Matrix (`[!]`)
Execute [HardwareCompatibilityMatrix.md](file:///c:/Users/CYBORG%2015/OneDrive/Documents/Mobile%20POS%20System/Docs/HardwareCompatibilityMatrix.md) on physical devices after running `npm install` online in `apps/mobile/`:
- [ ] Built-in camera barcode scanning (`EAN-13`, variable-weight `EAN-13`, QR) in low light.
- [ ] 58mm & 80mm Bluetooth thermal printing with English, Sinhala (`si`), and Tamil (`ta`) raster rendering (`requiresRasterRendering`).
- [ ] Cash drawer `ESC p` kick pulse on verified cash checkout & shift open.
- [ ] Phone (`375px`) & tablet portrait/landscape rotation across all screens (`pos`, `inventory`, `finance`, `reports`, `purchasing`, `employees`, `settings`).
- [ ] Light & dark mode visual & screen-reader (`TalkBack` / `VoiceOver`) verification.

## M12.7 — EAS Production Build & Store Submission (`[!]`)
- [ ] Configure `eas.json` production profiles and Android/iOS signing credentials.
- [ ] Run `eas build --platform android --profile production` and `eas build --platform ios --profile production`.
- [ ] Prepare Google Play Store & Apple App Store listings (EN/SI/TA screenshots, privacy nutrition labels declaring offline local-only storage).
- [ ] Final release sign-off by Owner / Product Lead.
