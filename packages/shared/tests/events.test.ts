import { describe, expect, it } from 'vitest';
import {
  SCHEMA_VERSION,
  joinRoomPayloadSchema,
  labelSchema,
  pinSchema,
  renamePayloadSchema,
} from '../src/events';

describe('U2.8 labelSchema: trimmed, 1 to 40 characters', () => {
  it.each([
    ['', false],
    ['   ', false],
    ['x', true],
    ['x'.repeat(40), true],
    ['x'.repeat(41), false],
  ])('%j -> valid %s', (label, valid) => {
    expect(labelSchema.safeParse(label).success).toBe(valid);
  });

  it('trims before checking the length, and stores the trimmed label', () => {
    expect(labelSchema.parse('  Desk  ')).toBe('Desk');
    // 40 characters plus padding is fine once trimmed.
    expect(labelSchema.parse(`  ${'x'.repeat(40)}  `)).toHaveLength(40);
    expect(labelSchema.safeParse(` ${'x'.repeat(41)} `).success).toBe(false);
  });

  it('applies to both room:join and room:rename', () => {
    const join = {
      schemaVersion: SCHEMA_VERSION,
      deviceUuid: '3b241101-e2bb-4255-8caf-4136c566a962',
      platform: 'windows',
      clientKind: 'browser',
    };
    expect(joinRoomPayloadSchema.safeParse({ ...join, label: ' ' }).success)
      .toBe(false);
    expect(joinRoomPayloadSchema.parse({ ...join, label: ' Desk ' }).label)
      .toBe('Desk');
    expect(renamePayloadSchema.safeParse({ label: 'x'.repeat(41) }).success)
      .toBe(false);
  });
});

describe('pinSchema: exactly 4 digits', () => {
  it.each([
    ['0000', true],
    ['0420', true],
    ['123', false],
    ['12345', false],
    ['12a4', false],
    [' 123', false],
  ])('%j -> valid %s', (pin, valid) => {
    expect(pinSchema.safeParse(pin).success).toBe(valid);
  });
});
