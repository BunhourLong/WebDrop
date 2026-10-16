import ReactTestRenderer, { act } from 'react-test-renderer';
import { Text } from 'react-native';
import type { TrustedPeers } from '@webdrop/client';
import SettingsScreen from './SettingsScreen';

const trusted: TrustedPeers = {
  'uuid-old': {
    label: 'Old Mac',
    platform: 'macos',
    pairedAt: 1,
    lastUsedAt: 1,
  },
  'uuid-new': {
    label: 'Pixel',
    platform: 'android',
    pairedAt: 2,
    lastUsedAt: 5,
  },
};

// Unmount so FlatList's render batching timer stops with its test.
let tree!: ReactTestRenderer.ReactTestRenderer;
afterEach(() => act(() => tree.unmount()));

const texts = () =>
  tree.root.findAllByType(Text).map(t => [t.props.children].flat().join(''));

test('lists trusted devices, most recently used first, and removes one', async () => {
  const onForget = jest.fn();
  await act(() => {
    tree = ReactTestRenderer.create(
      <SettingsScreen trusted={trusted} onForget={onForget} />,
    );
  });
  const names = texts().filter(t => t === 'Pixel' || t === 'Old Mac');
  expect(names).toEqual(['Pixel', 'Old Mac']);

  await act(() =>
    tree.root
      .findByProps({ accessibilityLabel: 'Remove Old Mac' })
      .props.onPress(),
  );
  expect(onForget).toHaveBeenCalledWith('uuid-old');
});

test('says how to add one when nothing is trusted', async () => {
  await act(() => {
    tree = ReactTestRenderer.create(
      <SettingsScreen trusted={{}} onForget={jest.fn()} />,
    );
  });
  expect(texts()).toContain(
    'No trusted devices. Pair with one on Home and it shows here.',
  );
});
