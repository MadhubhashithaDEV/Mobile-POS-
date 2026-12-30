# Hardware Compatibility Matrix Template (M12.4)

Use this QA matrix during physical device verification (`M12.6`) across Android and iOS targets.

| Category | Device / Model | Connection | Driver / Abstraction | Supported Width / Mode | EN / SI / TA Script Support | QA Status | Notes |
|---|---|---|---|---|---|---|---|
| **Thermal Printer** | Generic 80mm BT ESC/POS | Bluetooth Classic / BLE | `BluetoothService` + `PrintJobQueue` | 80mm (48 cols) | EN native; SI/TA via raster (`requiresRasterRendering`) | `[ ] Pending` | Test auto-cut & drawer kick `ESC p` |
| **Thermal Printer** | Generic 58mm Portable BT | Bluetooth Classic / BLE | `BluetoothService` + `PrintJobQueue` | 58mm (32 cols) | EN native; SI/TA via raster | `[ ] Pending` | Verify line wrapping at 32 chars |
| **Barcode Scanner** | Built-in Camera | On-device Camera | Expo Camera / `scanner.tsx` | EAN-13, Variable-Weight EAN-13, QR | N/A | `[ ] Pending` | Verify low-light & continuous scan |
| **Barcode Scanner** | USB / BT HID Wedge | HID Keyboard | Hardware input focus | EAN-13, Code 128 | N/A | `[ ] Pending` | Verify CR/LF suffix submit |
| **Cash Drawer** | RJ11 Kick Drawer | Via ESC/POS Printer | `CashDrawerService` (`ESC p`) | 12V / 24V kick pulse | N/A | `[ ] Pending` | Trigger only on verified cash/shift open |
| **NFC SoftPOS** | Certified Acquirer SDK | Android NFC | `NfcService` (`isBankCardAcceptanceCertified`) | Contactless EMV | N/A | `[ ] Pending` | Blocked unless acquirer SDK certified |
| **External Terminal** | Bank EDC / POS | Manual / Serial / IP | `ExternalTerminalAdapter` | Card / Tap | N/A | `[ ] Pending` | Requires approval code & receipt ref |
| **LANKAQR** | Acquirer Dynamic QR | API / Local Mock | `LankaQrProvider` | Dynamic EMVCo QR | N/A | `[ ] Pending` | Never mark paid from screenshot alone |
