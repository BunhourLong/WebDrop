import ReactTestRenderer, { act } from 'react-test-renderer';
import { Text } from 'react-native';
import type { TransferEntry } from '@webdrop/client';
import TransferDetailScreen from './TransferDetailScreen';

const transfer: TransferEntry = {
  kind: 'transfer',
  id: 'offer-1',
  at: 0,
  startedAt: 0,
  deviceUuid: 'pixel',
  label: 'Laptop B',
  platform: 'macos',
  direction: 'sent',
  outcome: 'completed',
  totalBytes: 1_048_576 + 14,
  files: [
    { name: 'one.bin', sizeBytes: 1_048_576, mimeType: '' },
    { name: 'three.txt', sizeBytes: 14, mimeType: 'text/plain' },
  ],
};

let tree!: ReactTestRenderer.ReactTestRenderer;
afterEach(() => act(() => tree.unmount()));

const texts = () => tree.root.findAllByType(Text).map(t => t.props.children);

test('lists every file with its size, then the total', async () => {
  await act(() => {
    tree = ReactTestRenderer.create(
      <TransferDetailScreen transfer={transfer} onBack={jest.fn()} />,
    );
  });
  expect(texts()).toEqual(
    expect.arrayContaining([
      'To Laptop B',
      'one.bin',
      '1.0 MB',
      'three.txt',
      '14 B',
      'Total sent',
    ]),
  );
});

test('an unknown id says so, and Back still works', async () => {
  const onBack = jest.fn();
  await act(() => {
    tree = ReactTestRenderer.create(<TransferDetailScreen onBack={onBack} />);
  });
  expect(texts()).toContain('Transfer not found');
  await act(() =>
    tree.root.findByProps({ accessibilityRole: 'button' }).props.onPress(),
  );
  expect(onBack).toHaveBeenCalled();
});

test('a received file says where it was saved, and shows it in Files', async () => {
  const onShow = jest.fn();
  await act(() => {
    tree = ReactTestRenderer.create(
      <TransferDetailScreen
        transfer={{ ...transfer, direction: 'received' }}
        saved={{
          'one.bin': { where: 'In iCloud Drive › Downloads', folder: '/icloud/Downloads' },
        }}
        onShow={onShow}
        onBack={jest.fn()}
      />,
    );
  });
  expect(texts()).toContain('In iCloud Drive › Downloads');
  const buttons = tree.root.findAll(
    n => n.props.accessibilityRole === 'button' && n.props.onPress && typeof n.type !== 'string',
  );
  const show = buttons.find(b =>
    b.findAllByType(Text).some(t => t.props.children === 'Show in Files'),
  )!;
  await act(() => show.props.onPress());
  expect(onShow).toHaveBeenCalledWith('/icloud/Downloads');
});
