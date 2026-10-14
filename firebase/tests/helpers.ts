/**
 * Shared setup for the emulator tests. They run under
 * `firebase emulators:exec`, which sets FIRESTORE_EMULATOR_HOST,
 * FIREBASE_AUTH_EMULATOR_HOST and GCLOUD_PROJECT.
 */
import { readFileSync } from 'node:fs';
import {
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  Timestamp,
  serverTimestamp,
  type FieldValue,
  type Firestore,
} from 'firebase/firestore';
import type { TimestampAdapter } from '@webdrop/shared/firestore';
import { RULES_PATH } from '../scripts/generate-rules';

export const PROJECT_ID = 'demo-webdrop';

/** The shared mappers' adapter for the web SDK. */
export const webTs: TimestampAdapter<Timestamp, FieldValue> = {
  fromMillis: ms => Timestamp.fromMillis(ms),
  toMillis: value => {
    if (value instanceof Timestamp) return value.toMillis();
    throw new TypeError('not a Firestore Timestamp');
  },
  serverTimestamp: () => serverTimestamp(),
};

export async function rulesEnv(rules = readFileSync(RULES_PATH, 'utf8')) {
  return initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules },
  });
}

/**
 * The test contexts hand back the compat Firestore type; the modular
 * functions unwrap it, so the cast only changes the static type.
 */
export function dbAs(env: RulesTestEnvironment, uid?: string): Firestore {
  const ctx = uid
    ? env.authenticatedContext(uid, { email: `${uid}@webdrop.test` })
    : env.unauthenticatedContext();
  return ctx.firestore() as unknown as Firestore;
}

/** Writes with the rules off, to set up existing documents. */
export async function asAdmin(
  env: RulesTestEnvironment,
  fn: (db: Firestore) => Promise<unknown>,
) {
  await env.withSecurityRulesDisabled(ctx =>
    fn(ctx.firestore() as unknown as Firestore).then(() => undefined),
  );
}
