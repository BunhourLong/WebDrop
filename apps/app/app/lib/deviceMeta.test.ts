import { deviceMeta } from './deviceMeta';

test('names the platform properly and capitalises the client', () => {
  expect(deviceMeta('macos', 'browser')).toBe('macOS · Browser');
  expect(deviceMeta('windows', 'browser')).toBe('Windows · Browser');
});

test('an app that names its platform is not repeated', () => {
  expect(deviceMeta('ios', 'iOS app')).toBe('iOS app');
  expect(deviceMeta('android', 'Android app')).toBe('Android app');
});

test('no client kind: just the platform', () => {
  expect(deviceMeta('linux', '')).toBe('Linux');
});
