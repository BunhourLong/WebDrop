/**
 * Runs a command under `firebase emulators:exec` (Auth + Firestore, project
 * demo-webdrop), then stops any emulator left behind. Run from the repo root,
 * where firebase.json is.
 *
 *   tsx firebase/scripts/with-emulators.ts "<command>"
 *   tsx firebase/scripts/with-emulators.ts --stop     only stop leftovers
 *
 * Why: on Windows, firebase-tools's SIGINT never reaches the Firestore
 * emulator's Java process. It outlives the CLI, keeps port 8080, and the
 * next run fails with "Could not start Firestore Emulator, port taken". Only
 * emulators for the demo project are matched, never anything else.
 */
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
import { spawnSync } from 'node:child_process';

export const PROJECT_ID = 'demo-webdrop';

export function stopLeftoverEmulators(): void {
  // macOS and Linux deliver the SIGINT, so nothing is left behind there.
  if (process.platform !== 'win32') return;
  const ps = [
    `Get-CimInstance Win32_Process -Filter "Name='java.exe'"`,
    `Where-Object { $_.CommandLine -like '*cloud-firestore-emulator*--project_id ${PROJECT_ID}*' }`,
    `ForEach-Object { Stop-Process -Id $_.ProcessId -Force; "Stopped a leftover Firestore emulator (pid $($_.ProcessId))." }`,
  ].join(' | ');
  spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', ps],
    {
      stdio: 'inherit',
    },
  );
}

function main(): number {
  const arg = process.argv[2];
  stopLeftoverEmulators();
  if (arg === '--stop') return 0;
  if (!arg) {
    console.error('usage: with-emulators.ts "<command>" | --stop');
    return 2;
  }
  if (arg.includes('"')) {
    console.error('The command must not contain double quotes.');
    return 2;
  }
  const result = spawnSync(
    `firebase emulators:exec --only auth,firestore --project ${PROJECT_ID} "${arg}"`,
    { stdio: 'inherit', shell: true },
  );
  stopLeftoverEmulators();
  return result.status ?? 1;
}

process.exit(main());
