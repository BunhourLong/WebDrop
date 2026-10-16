import { defaultLabel } from './deviceLabel';

test('Android uses the phone model, trimmed to the 40-char label limit', () => {
  expect(defaultLabel('android', { Model: 'Pixel 8' })).toBe('Pixel 8');
  expect(defaultLabel('android', { Model: '  SM-S918B  ' })).toBe('SM-S918B');
  expect(defaultLabel('android', { Model: 'x'.repeat(50) })).toHaveLength(40);
});

test('Android without a model falls back to a generic name', () => {
  expect(defaultLabel('android', {})).toBe('Android phone');
  expect(defaultLabel('android', { Model: '   ' })).toBe('Android phone');
});

test('iOS says iPhone or iPad', () => {
  expect(defaultLabel('ios', { interfaceIdiom: 'phone' })).toBe('iPhone');
  expect(defaultLabel('ios', { interfaceIdiom: 'pad' })).toBe('iPad');
});
