/**
 * Small helpers shared by the socket handlers, so each handler stays a thin
 * "validate -> call service -> emit" strip with no duplicated plumbing.
 */
import type { z } from 'zod';
import type { Ack, AckFn, SocketError, SocketErrorCode } from '@shared/events';

export function ok<T>(data: T): Ack<T> {
  return { ok: true, data };
}

export function fail(
  code: SocketErrorCode,
  message: string,
  extra?: Pick<SocketError, 'attemptsLeft'>,
): Ack<never> {
  return { ok: false, error: { code, message, ...extra } };
}

export function toSocketError(
  code: SocketErrorCode,
  message: string,
): SocketError {
  return { code, message };
}

/**
 * Validates an inbound payload against its zod schema. On failure it acks with
 * BAD_REQUEST and returns undefined, so the caller can simply early-return.
 */
export function parsePayload<S extends z.ZodTypeAny>(
  schema: S,
  payload: unknown,
  ack: AckFn<never> | undefined,
): z.infer<S> | undefined {
  const parsed = schema.safeParse(payload);

  if (!parsed.success) {
    const message = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
    ack?.(fail('BAD_REQUEST', message));
    return undefined;
  }

  return parsed.data;
}
