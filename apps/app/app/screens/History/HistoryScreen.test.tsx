import ReactTestRenderer, { act } from 'react-test-renderer';
import { Text } from 'react-native';
import type { TransferEntry } from '@webdrop/client';
import HistoryScreen from './HistoryScreen';

const entry: TransferEntry = {
  kind: 'transfer',
  id: 'offer-1',
  at: 0,
  startedAt: 0,
  deviceUuid: 'pixel',
  label: 'Pixel',
  platform: 'android',
  direction: 'received',
  outcome: 'declined',
  totalBytes: 3,
  files: [{ name: 'a.txt', sizeBytes: 3, mimeType: 'text/plain' }],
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
  expect(texts()).toContain('No transfers yet.');

  await act(() =>
    tree.update(<HistoryScreen history={[entry]} onOpen={onOpen} />),
  );
  expect(texts()).toEqual(expect.arrayContaining(['Pixel', 'Declined a.txt']));
  await act(() =>
    tree.root.findByProps({ accessibilityRole: 'button' }).props.onPress(),
  );
  expect(onOpen).toHaveBeenCalledWith('pixel');
});
