# Virtual Phone Farm

Private Windows desktop application for registering, organizing, launching, monitoring, and managing multiple Android virtual devices (AVDs) from a single centralized dashboard.

Designed for legitimate Android application testing, private content preparation, and hardware-safe device fleet management on Windows 11.

---

## Hardware-Safe Design & Scalability

Built and tuned for an **ASUS TUF F15** (11th Gen Intel Core i5-11400H, 6 cores / 12 threads, 24 GB RAM, 512 GB SSD, Windows 11):

- **Initial Profile Fleet**: Automatically seeds **50 managed virtual device profiles** (`VPHONE-001` through `VPHONE-050`) across 5 groups (`Group A` – `Group E`) in SQLite.
- **Safe Concurrency Limits**: Defaults to **maximum 2 running emulators**, **1 simultaneous boot operation**, **30 s startup cooldown**, RAM warning at **75%** / critical at **85%**, and CPU warning at **85%** / critical at **95%**.
- **Resource Protection Guard**: Evaluates live CPU, RAM, projected RAM impact, slot limits, active boots, cooldown, duplicate AVD processes, SDK availability, and AVD presence before every single and bulk launch. Bulk startups queue sequentially and never bypass guard limits.
- **Future Scaling Architecture (Stage 2: 250 profiles / Stage 3: 1,000 profiles)**: The device schema already includes a `worker_id` index for device-to-worker assignment, and every subsystem (`DeviceService`, `EmulatorManager`, `ResourceGuardService`, `MonitoringService`, `AdbService`) is decoupled behind clean service interfaces so remote worker agents, worker health monitoring, and remote job scheduling can be attached without rewriting the UI or database layer.

---

## Prerequisites & Android SDK Setup (Windows 11)

### Already Required for Development
- **Node.js** >= 22 (tested on Node v26.13.1, npm 11.20.0)
- **Git**

### Required for Real Android Emulator Execution
Install Android Studio (which includes the bundled JetBrains Runtime JDK, Android SDK, Platform-Tools/`adb`, Android Emulator, and SDK Manager):

1. **Install Android Studio** (recommended):
   ```powershell
   winget install -e --id Google.AndroidStudio
   ```
   *(Or download from https://developer.android.com/studio)*

2. **Open Android Studio → Settings → Languages & Frameworks → Android SDK → SDK Tools** and install:
   - **Android SDK Platform-Tools** (`adb.exe`)
   - **Android Emulator** (`emulator.exe`)
   - **Android SDK Command-line Tools (latest)** (`avdmanager.bat`, `sdkmanager.bat`)
   - **Android Emulator hypervisor driver** (or enable Windows Hypervisor Platform below)

3. **Install a System Image** (example: Android 14 Google APIs x86_64):
   ```powershell
   & "$env:LOCALAPPDATA\Android\Sdk\cmdline-tools\latest\bin\sdkmanager.bat" "platform-tools" "emulator" "system-images;android-34;google_apis;x86_64"
   ```

4. **Set Environment Variables** (optional — the app auto-detects `%LOCALAPPDATA%\Android\Sdk` and also allows custom paths in **Settings**):
   ```powershell
   [Environment]::SetEnvironmentVariable("ANDROID_SDK_ROOT", "$env:LOCALAPPDATA\Android\Sdk", "User")
   [Environment]::SetEnvironmentVariable("ANDROID_HOME", "$env:LOCALAPPDATA\Android\Sdk", "User")
   ```

5. **Enable Hardware Virtualization (Windows 11)**:
   Run PowerShell **as Administrator**:
   ```powershell
   Enable-WindowsOptionalFeature -Online -FeatureName HypervisorPlatform -NoRestart
   Enable-WindowsOptionalFeature -Online -FeatureName VirtualMachinePlatform -NoRestart
   ```
   Also ensure Intel VT-x / Virtualization Technology is enabled in the ASUS UEFI BIOS (Press `F2` at boot → Advanced → Intel Virtualization Technology → Enabled).

---

## Project Structure

```text
virtual-phone-farm/
├── electron/
│   ├── main.ts                  # Electron main process, security policy, vpf-media:// protocol
│   ├── preload.ts               # Sandboxed contextBridge exposing allowlisted window.vpf API
│   └── ipc/
│       ├── router.ts            # Zod-validated IPC dispatcher (unit-testable)
│       └── registerHandlers.ts  # Electron ipcMain + native file dialog bindings
├── shared/
│   ├── constants.ts             # Statuses, default groups/profiles, regex validators
│   ├── settings.ts              # Zod schema & defaults for application settings
│   ├── schemas.ts               # Zod input schemas for every IPC channel
│   ├── ipc.ts                   # Typed IPC contract & event definitions
│   └── types.ts                 # Shared DTOs
├── backend/
│   ├── container.ts             # Dependency wiring, startup & graceful shutdown
│   ├── database/
│   │   ├── schema.ts            # Drizzle ORM SQLite schema (10 tables + constraints/indexes)
│   │   ├── client.ts            # SQLite WAL connection & automatic migrations
│   │   └── migrations/          # Generated Drizzle SQL migrations
│   ├── services/
│   │   ├── activity/            # ActivityService (structured logging + live stream)
│   │   ├── adb/                 # SdkService (SDK/Java/tool detection), AdbService
│   │   ├── apps/                # AppService (installed apps, validated APK install/uninstall)
│   │   ├── backup/              # BackupService (SQLite online backup, restore, relocation)
│   │   ├── content/             # ContentService (projects, folders, local media library)
│   │   ├── device/              # DeviceService, GroupService, 50-profile initial seeder
│   │   ├── emulator/            # AvdService, EmulatorManager (true boot-checked lifecycle)
│   │   ├── monitoring/          # ProcessMonitor (Win32_Process), MonitoringService
│   │   ├── resource/            # resourceMath, resourceGuard, ResourceGuardService
│   │   └── settings/            # SettingsService (validated persisted configuration)
│   └── utils/                   # AppError, EventBus, safe argv ProcessRunner, path/APK guards
├── src/                         # React + TypeScript + Vite + Tailwind CSS + Recharts UI
│   ├── context/AppContext.tsx   # Live state & IPC push event subscriptions
│   ├── layouts/MainLayout.tsx   # Responsive collapsible sidebar + live telemetry bar
│   ├── components/              # Modals, ConfirmDialog, DeviceModal, DeviceDetailsDrawer, badges
│   ├── pages/                   # All 9 dashboard views
│   └── services/api.ts          # Typed frontend IPC wrapper
├── scripts/
│   ├── build-electron.mjs       # esbuild bundler for main & preload
│   ├── dev.mjs                  # Hot-reloading Vite + Electron dev runner
│   ├── test.mjs                 # Runs Vitest inside Electron's Node runtime
│   ├── smoke.mjs                # End-to-end Electron launch & restart persistence check
│   └── make-icon.mjs            # Generates build/icon.png and build/icon.ico
├── storage/                     # Runtime videos, images, backups
└── tests/
    ├── unit/                    # Automated unit tests (mocked ADB/emulator processes)
    └── integration/             # Real Android SDK / ADB integration tests (skips if SDK absent)
```

---

## Application Modules (9 Pages)

1. **Overview Dashboard**: Real-time device counts (`Total`, `Running`, `Stopped/Registered`, `Starting`, `Booting`, `Errors`, `Available Slots`), live CPU/RAM/Storage/Emulator process metrics, four Recharts graphs (CPU history, RAM history, emulator activity, status distribution), and live recent activity.
2. **All Devices**: Full registry of 50+ profiles with search, group/status filters, sorting (name, created date, last activity), Table/Grid views, single & bulk start/stop/restart/move/refresh, create/edit profile modal, slide-over details drawer (live ADB properties, Resource Guard pre-flight check, AVD creation/deletion, session & activity history), and safe profile deletion that preserves underlying AVD files unless explicitly confirmed.
3. **Device Groups**: Create, rename, edit, and delete groups; prevents deleting non-empty groups unless a destination group is selected for atomic device reassignment.
4. **Emulator Manager**: Android SDK/ADB/Emulator/avdmanager/Java auto-detection, connected ADB devices (`device`, `offline`, `unauthorized`), existing AVDs on disk, installed system images, launch queue, and on-demand AVD creation.
5. **Resource Monitor**: Live host & emulator CPU/RAM/Disk telemetry, historical windows (`5m` to `24h`), Resource Guard status & cooldown display, and individual QEMU emulator process table (PID, AVD, memory, CPU%, uptime, stop button).
6. **Application Manager**: Inspect user/system packages and versions on running emulators, install validated local `.apk` files (verified extension, size, ZIP header, and `AndroidManifest.xml`), check package status, uninstall with confirmation, and view command logs.
7. **Content Workspace**: Organize local videos and images into projects and folders with inline image/video preview (`vpf-media://` with Range seeking), captions, notes, tags, and preparation statuses (`Draft`, `In Preparation`, `Ready`, `Published`, `Archived`).
8. **Activity Logs**: Filterable, searchable, paginated event log (`INFO`, `SUCCESS`, `WARNING`, `ERROR`) streamed in real time.
9. **Settings**: Android SDK paths with directory/file pickers and detection refresh, Resource Guard limits and emulator GPU/headless/cold-boot options, Dark/Light theme and UI preferences, and SQLite database location, online backup, and verified restore.

---

## Security Architecture

- Electron `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`.
- Strict `preload.ts` channel and event allowlist — zero Node.js APIs exposed to React.
- Every IPC handler validates input with Zod schemas before reaching backend services.
- All external commands (`adb`, `emulator`, `avdmanager`, `powershell.exe`) execute via fixed argument vectors (`shell: false`) with strict regex validation for serials, package names, and AVD names, plus timeouts and process-tree cleanup.
- Local media previews are jailed to `storage/videos` and `storage/images` via a custom `vpf-media://` protocol rejecting path traversal.
- Destructive operations (deleting profiles, deleting AVD disk files, uninstalling APKs, deleting projects/media, restoring backups) require explicit user confirmation.

---

## Exact Commands

### 1. Install Dependencies
```powershell
npm install
node node_modules\electron\install.js
```
*(Note: `better-sqlite3` ships a prebuilt N-API Windows binary `prebuilds/win32-x64.node`, so Visual Studio C++ Build Tools are not required.)*

### 2. Run Development Mode
```powershell
npm run dev
```

### 3. Typecheck
```powershell
npm run typecheck
```

### 4. Run Automated Unit Tests
```powershell
npm test
```

### 5. Run Real Android SDK Integration Tests
*(Requires Android SDK installed; skips cleanly and explicitly if absent.)*
```powershell
npm run test:integration
```

### 6. Build Production Bundles
```powershell
npm run build
```

### 7. Verify Live Electron Launch & DB Persistence (Smoke Test)
```powershell
npm run smoke
```

### 8. Build Windows Installer (NSIS `.exe`)
```powershell
npm run dist
```
Output installer: `release\Virtual-Phone-Farm-Setup-1.0.0-x64.exe`
Unpacked executable: `release\win-unpacked\Virtual Phone Farm.exe`

### 9. Launch the Packaged Application
- Run the unpacked binary directly:
  ```powershell
  & ".\release\win-unpacked\Virtual Phone Farm.exe"
  ```
- Or run the NSIS installer to install with Start Menu / Desktop shortcuts:
  ```powershell
  & ".\release\Virtual-Phone-Farm-Setup-1.0.0-x64.exe"
  ```
