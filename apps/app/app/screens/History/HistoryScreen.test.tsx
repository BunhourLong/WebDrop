import ReactTestRenderer, { act } from 'react-test-renderer';
import { Text } from 'react-native';
import type { HistoryEntry } from '@webdrop/client';
import HistoryScreen from './HistoryScreen';

const entry: HistoryEntry = {
  kind: 'pairing',
  at: 0,
  deviceUuid: 'pixel',
  label: 'Pixel',
  platform: 'android',
  role: 'receiver',
  outcome: 'closed',
};

// Unmount so FlatList's render batching timer stops with its test.
let tree!: ReactTestRenderer.ReactTestRenderer;
afterEach(() => act(() => tree.unmount()));

const texts = () => tree.root.findAllByType(Text).map(t => t.props.children);

test('lists pairings and opens the device of a tapped row', async () => {
  const onOpen = jest.fn();
  await act(() => {
    tree = ReactTestRenderer.create(
      <HistoryScreen history={[]} onOpen={onOpen} />,
    );
  });
  expect(texts()).toContain('No pairings or transfers yet.');

  await act(() =>
    tree.update(<HistoryScreen history={[entry]} onOpen={onOpen} />),
  );
  expect(texts()).toEqual(expect.arrayContaining(['Pixel', 'You declined']));
  await act(() =>
    tree.root.findByProps({ accessibilityRole: 'button' }).props.onPress(),
  );
  expect(onOpen).toHaveBeenCalledWith('pixel');
});
