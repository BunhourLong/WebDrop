/**
 * Limits and formats for the Firestore data layer (FIRESTORE_SETUP data
 * model). firebase/scripts/generate-rules.ts reads these too, so the client
 * schemas and the Security Rules can't drift apart.
 */
import { pairingFailedPayloadSchema, platformSchema } from '../events';

/**
 * Most files one transfer offer may carry (D6). Enforced by the Security
 * Rules and the transfer schemas here.
 *
 * TODO(SP3): there is no transfer-offer zod schema yet. When it lands, give
 * its file list `.max(MAX_FILES_PER_OFFER)`, and have
 * `TransferController.sendFiles()` refuse more files with an error instead of
 * truncating.
 */
export const MAX_FILES_PER_OFFER = 100;

export const LABEL_MAX_LENGTH = 40;
export const DISPLAY_NAME_MAX_LENGTH = 40;
export const FILE_NAME_MAX_LENGTH = 255;
export const MIME_MAX_LENGTH = 255;

/** Default page for the History screen's cloud query (D13). */
export const HISTORY_PAGE_SIZE = 50;
/** Largest `limit` the rules allow on any list query (D13). */
export const QUERY_LIMIT_MAX = 100;

/** How far in the future `finishedAt` may be, to reject broken clocks. */
export const CLOCK_SKEW_MS = 5 * 60 * 1000;

export const PLATFORMS = platformSchema.options;
export const DIRECTIONS = ['sent', 'received'] as const;
export const OUTCOMES = [
  'completed',
  'declined',
  'cancelled',
  'failed',
] as const;
/** `sender` showed the PIN. */
export const PAIRING_ROLES = ['sender', 'receiver'] as const;
/** `closed` = this device cancelled or declined; the rest as `pairing:failed`. */
export const PAIRING_OUTCOMES = [
  'paired',
  'closed',
  ...pairingFailedPayloadSchema.shape.reason.options,
] as const;

/** Lowercase RFC 4122 v4, as `uuidV4()` in packages/client makes them. */
export const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** 64 lowercase hex characters (D15). */
export const SHA256_REGEX = /^[0-9a-f]{64}$/;

export const COLLECTIONS = {
  users: 'users',
  devices: 'devices',
  trustedPairs: 'trustedPairs',
  transfers: 'transfers',
  pairings: 'pairings',
} as const;
