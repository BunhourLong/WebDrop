/**
 * App-side shapes of the Firestore documents, with timestamps in epoch ms
 * (D8). Each schema mirrors a check in firebase/rules, so a bad record fails
 * here, before it reaches the offline queue.
 *
 * Strings must already be trimmed (D14) and hashes lowercase (D15): the
 * mappers normalise before they validate.
 */
import { z } from 'zod';
import { platformSchema } from '../events';
import {
  CLOCK_SKEW_MS,
  DIRECTIONS,
  DISPLAY_NAME_MAX_LENGTH,
  FILE_NAME_MAX_LENGTH,
  LABEL_MAX_LENGTH,
  MAX_FILES_PER_OFFER,
  MIME_MAX_LENGTH,
  OUTCOMES,
  PAIRING_OUTCOMES,
  PAIRING_ROLES,
  SHA256_REGEX,
  UUID_V4_REGEX,
} from './constants';

const isTrimmed = (s: string) => s === s.trim();
const trimmedMessage = 'must not start or end with whitespace';

export const uuidV4Schema = z
  .string()
  .regex(UUID_V4_REGEX, 'must be a lowercase v4 UUID');
export const sha256Schema = z
  .string()
  .regex(SHA256_REGEX, 'must be 64 lowercase hex characters');
export const millisSchema = z.number().int().nonnegative();
const countSchema = z.number().int().nonnegative();

/** Label as stored: unlike events' `labelSchema` it rejects, not trims. */
export const storedLabelSchema = z
  .string()
  .min(1)
  .max(LABEL_MAX_LENGTH)
  .refine(isTrimmed, trimmedMessage);

export const displayNameSchema = z
  .string()
  .min(1)
  .max(DISPLAY_NAME_MAX_LENGTH)
  .refine(isTrimmed, trimmedMessage)
  .nullable();

export const directionSchema = z.enum(DIRECTIONS);
export const outcomeSchema = z.enum(OUTCOMES);

/** `users/{uid}` */
export const userAccountSchema = z.object({
  uid: z.string().min(1),
  /** Null for an anonymous account. */
  email: z.string().email().nullable(),
  displayName: displayNameSchema,
  createdAt: millisSchema,
});

/** `users/{uid}/devices/{deviceUuid}` */
export const deviceIdentitySchema = z.object({
  deviceUuid: uuidV4Schema,
  label: storedLabelSchema,
  platform: platformSchema,
  createdAt: millisSchema,
  lastSeenAt: millisSchema,
});

/** `users/{uid}/devices/{deviceUuid}/trustedPairs/{peerUuid}` */
export const trustedPairSchema = z.object({
  peerUuid: uuidV4Schema,
  peerLabel: storedLabelSchema,
  peerPlatform: platformSchema,
  pairedAt: millisSchema,
  lastUsedAt: millisSchema,
});

/**
 * One file in a transfer. `fileId` and `compressed` exist on the app side
 * (Report Table 18) but are not stored.
 */
export const fileDescriptorSchema = z.object({
  name: z.string().min(1).max(FILE_NAME_MAX_LENGTH),
  sizeBytes: countSchema,
  /** Browsers give "" for unknown types. */
  mimeType: z.string().max(MIME_MAX_LENGTH),
  sha256: sha256Schema,
  fileId: z.string().optional(),
  compressed: z.boolean().optional(),
});

const historyRecordObject = z.object({
  /** The transfer id (= offerId) and the document id. */
  id: uuidV4Schema,
  deviceUuid: uuidV4Schema,
  direction: directionSchema,
  peerUuid: uuidV4Schema,
  peerLabel: storedLabelSchema,
  outcome: outcomeSchema,
  fileCount: countSchema,
  totalBytes: countSchema,
  relayed: z.boolean(),
  startedAt: millisSchema,
  finishedAt: millisSchema,
  files: z.array(fileDescriptorSchema).min(1).max(MAX_FILES_PER_OFFER),
  /** Server time of the upload; absent until the server has it (D9). */
  uploadedAt: millisSchema.optional(),
  /** Derived from `hasPendingWrites`, never stored. */
  synced: z.boolean().optional(),
});

/** `users/{uid}/transfers/{transferId}` as read back. */
export const historyRecordSchema = historyRecordObject
  .refine(r => r.fileCount === r.files.length, {
    message: 'fileCount must equal files.length',
    path: ['fileCount'],
  })
  .refine(r => r.startedAt <= r.finishedAt, {
    message: 'startedAt must not be after finishedAt',
    path: ['startedAt'],
  });

/**
 * A record about to be written. Adds the rules' clock check, which only
 * makes sense at write time: `finishedAt` no later than now + CLOCK_SKEW_MS.
 */
export const historyRecordWriteSchema = (now = Date.now()) =>
  historyRecordSchema.refine(r => r.finishedAt <= now + CLOCK_SKEW_MS, {
    message: 'finishedAt is in the future (device clock?)',
    path: ['finishedAt'],
  });

/** `users/{uid}/pairings/{id}`: one PIN pairing attempt, write-once. */
export const pairingRecordSchema = z.object({
  id: uuidV4Schema,
  /** This device. */
  deviceUuid: uuidV4Schema,
  peerUuid: uuidV4Schema,
  peerLabel: storedLabelSchema,
  peerPlatform: platformSchema,
  role: z.enum(PAIRING_ROLES),
  outcome: z.enum(PAIRING_OUTCOMES),
  at: millisSchema,
});

export type UserAccount = z.infer<typeof userAccountSchema>;
export type DeviceIdentity = z.infer<typeof deviceIdentitySchema>;
export type TrustedPair = z.infer<typeof trustedPairSchema>;
export type FileDescriptor = z.infer<typeof fileDescriptorSchema>;
export type HistoryRecord = z.infer<typeof historyRecordSchema>;
export type Direction = z.infer<typeof directionSchema>;
export type Outcome = z.infer<typeof outcomeSchema>;
export type PairingRecord = z.infer<typeof pairingRecordSchema>;
