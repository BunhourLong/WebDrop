/**
 * Admin SDK helpers shared by the seed and purge scripts and their tests.
 */
import { getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import type { TimestampAdapter } from '@webdrop/shared/firestore';

/** The shared mappers' adapter for the Admin SDK. */
export const adminTs: TimestampAdapter<Timestamp, FieldValue> = {
  fromMillis: ms => Timestamp.fromMillis(ms),
  toMillis: value => {
    if (value instanceof Timestamp) return value.toMillis();
    throw new TypeError('not a Firestore Timestamp');
  },
  serverTimestamp: () => FieldValue.serverTimestamp(),
};

export function adminApp(projectId: string): App {
  return (
    getApps().find(a => a.options.projectId === projectId) ??
    initializeApp({ projectId }, projectId)
  );
}

export const adminServices = (projectId: string) => {
  const app = adminApp(projectId);
  return { db: getFirestore(app), auth: getAuth(app) };
};

export type AdminServices = ReturnType<typeof adminServices>;

/**
 * Why the emulator environment is unsafe to seed, or null if it is safe:
 * both emulator hosts set, and a `demo-` project, which can't reach real
 * resources.
 */
export function emulatorEnvProblem(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const missing = [
    'FIRESTORE_EMULATOR_HOST',
    'FIREBASE_AUTH_EMULATOR_HOST',
    'GCLOUD_PROJECT',
  ].filter(name => !env[name]);
  if (missing.length) return `${missing.join(', ')} not set`;
  if (!env.GCLOUD_PROJECT!.startsWith('demo-')) {
    return `GCLOUD_PROJECT is "${env.GCLOUD_PROJECT}", not a demo- project`;
  }
  return null;
}

/** Deletes every document and every Auth user in the emulators. */
export async function clearEmulators(
  projectId: string,
  env: NodeJS.ProcessEnv = process.env,
) {
  const problem = emulatorEnvProblem(env);
  if (problem) throw new Error(`Refusing to clear: ${problem}`);
  const urls = [
    `http://${env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${projectId}/databases/(default)/documents`,
    `http://${env.FIREBASE_AUTH_EMULATOR_HOST}/emulator/v1/projects/${projectId}/accounts`,
  ];
  for (const url of urls) {
    const res = await fetch(url, { method: 'DELETE' });
    if (!res.ok)
      throw new Error(`DELETE ${url}: ${res.status} ${await res.text()}`);
  }
}
