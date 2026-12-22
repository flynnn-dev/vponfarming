import { describe, expect, it } from 'vitest';
import { AdbService } from '@backend/services/adb/adbService';
import { SdkService } from '@backend/services/adb/sdkService';
import { AvdService } from '@backend/services/emulator/avdService';
import { createTestCore } from '../helpers/testCore';

/**
 * REAL Android SDK / ADB / AVD integration test suite.
 * Never uses mocks: if the host machine does not have an Android SDK installed,
 * this suite explicitly reports that real emulator integration tests were skipped
 * rather than pretending mocked tests verified the real SDK.
 */
const core = createTestCore();
const sdk = new SdkService(core.settings, core.bus);
const status = await sdk.detect();
core.handle.close();

describe.skipIf(!status.detected)('Real Android SDK & ADB integration (host SDK)', () => {
  it('connects to real adb server and queries real attached devices & AVDs', async () => {
    const c = createTestCore();
    try {
      const s = new SdkService(c.settings, c.bus);
      const st = await s.detect();
      expect(st.detected).toBe(true);
      expect(st.adbVersion).toBeTruthy();
      expect(st.emulatorVersion).toBeTruthy();

      const adb = new AdbService(s);
      await adb.startServer();
      const attached = await adb.listDevices();
      expect(Array.isArray(attached)).toBe(true);

      const avd = new AvdService(s);
      const avds = avd.list(true);
      expect(Array.isArray(avds)).toBe(true);
    } finally {
      c.handle.close();
    }
  });
});

if (!status.detected) {
  console.warn(
    `[integration] Android SDK not detected on this host (${status.problems.join('; ')}). Real emulator integration tests were skipped.`,
  );
}
