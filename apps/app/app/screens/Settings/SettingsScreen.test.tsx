import ReactTestRenderer, { act } from 'react-test-renderer';
import { Text } from 'react-native';
import type { TrustedPeers } from '@webdrop/client';
import SettingsScreen from './SettingsScreen';

const trusted: TrustedPeers = {
  old: { label: 'Old', platform: 'android', pairedAt: 0, lastUsedAt: 1 },
  fresh: { label: 'Fresh', platform: 'ios', pairedAt: 0, lastUsedAt: 9 },
};

let tree!: ReactTestRenderer.ReactTestRenderer;
afterEach(() => act(() => tree.unmount()));

const texts = () => tree.root.findAllByType(Text).map(t => t.props.children);

test('lists trusted devices, latest used first, and removes one', async () => {
  const onForget = jest.fn();
  await act(() => {
    tree = ReactTestRenderer.create(
      <SettingsScreen trusted={trusted} onForget={onForget} />,
    );
  });
  const names = texts().filter(t => t === 'Fresh' || t === 'Old');
  expect(names).toEqual(['Fresh', 'Old']);
  await act(() =>
    tree.root.findByProps({ accessibilityLabel: 'Remove Old' }).props.onPress(),
  );
  expect(onForget).toHaveBeenCalledWith('old');
});

test('says so when there are no trusted devices', async () => {
  await act(() => {
    tree = ReactTestRenderer.create(
      <SettingsScreen trusted={{}} onForget={jest.fn()} />,
    );
  });
  expect(texts()).toContain(
    'No trusted devices. Pair with one on Home and it shows here.',
  );
});
