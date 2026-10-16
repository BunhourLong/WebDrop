import ReactTestRenderer, { act } from 'react-test-renderer';
import { Text } from 'react-native';
import type { TransferEntry } from '@webdrop/client';
import PressableScale from 'components/PressableScale';
import TransferDetailScreen from './TransferDetailScreen';

const transfer: TransferEntry = {
  kind: 'transfer',
  id: 't1',
  at: 0,
  startedAt: 0,
  deviceUuid: 'pixel',
  label: 'Pixel',
  platform: 'android',
  direction: 'received',
  outcome: 'completed',
  totalBytes: 3_147_776,
  files: [
    { name: 'a.jpg', sizeBytes: 2048, mimeType: 'image/jpeg' },
    { name: 'b.pdf', sizeBytes: 3_145_728, mimeType: 'application/pdf' },
  ],
};

let tree!: ReactTestRenderer.ReactTestRenderer;
afterEach(() => act(() => tree.unmount()));

const texts = () => tree.root.findAllByType(Text).map(t => t.props.children);

test('shows each file with its size, then the total, and goes back', async () => {
  const onBack = jest.fn();
  await act(() => {
    tree = ReactTestRenderer.create(
      <TransferDetailScreen transfer={transfer} onBack={onBack} />,
    );
  });
  expect(texts()).toEqual(
    expect.arrayContaining([
      'From Pixel',
      'a.jpg',
      '2.0 KB',
      'b.pdf',
      '3.0 MB',
      'Total received',
    ]),
  );
  expect(texts()).not.toContain('image/jpeg · 2.0 KB');
  await act(() => tree.root.findByType(PressableScale).props.onPress());
  expect(onBack).toHaveBeenCalled();
});

test('a transfer that never moved totals what was offered', async () => {
  await act(() => {
    tree = ReactTestRenderer.create(
      <TransferDetailScreen
        transfer={{ ...transfer, direction: 'sent', outcome: 'declined' }}
        onBack={jest.fn()}
      />,
    );
  });
  expect(texts()).toEqual(
    expect.arrayContaining(['To Pixel', 'Total offered']),
  );
});
