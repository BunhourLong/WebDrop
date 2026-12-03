import ReactTestRenderer, { act } from 'react-test-renderer';
import { ScrollView, Text, TextInput } from 'react-native';
import type { Peer } from '@shared/events';
import type { TransferView } from '@webdrop/client';
import HomeScreen from './HomeScreen';

type Props = Parameters<typeof HomeScreen>[0];

const peer = { deviceUuid: '', clientKind: '', joinedAt: 0 };
const peers: Peer[] = [
  { ...peer, id: 'me', label: 'iPhone', platform: 'ios' },
  { ...peer, id: 'other', label: 'Laptop', platform: 'macos' },
];

// Unmount so the PIN countdown's interval stops with its test.
let mounted: ReactTestRenderer.ReactTestRenderer | undefined;
afterEach(() => act(() => mounted?.unmount()));

async function renderHome(props: Partial<Props> = {}) {
  const handlers = {
    onRename: jest.fn(),
    onPair: jest.fn(),
    onRedeemPin: jest.fn(),
    onClosePairing: jest.fn(),
  };
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await act(() => {
    tree = ReactTestRenderer.create(
      <HomeScreen
        peers={peers}
        selfId="me"
        trusted={{}}
        {...handlers}
        {...props}
      />,
    );
  });
  mounted = tree;
  return { tree, ...handlers };
}

/** Each wrapper layer repeats the props, so look buttons up by their text. */
function press(tree: ReactTestRenderer.ReactTestRenderer, label: string) {
  const button = tree.root.find(
    n =>
      n.props.accessibilityRole === 'button' &&
      n.props.onPress &&
      n.findAllByType(Text).some(t => t.props.children === label),
  );
  return act(() => button.props.onPress());
}

const texts = (tree: ReactTestRenderer.ReactTestRenderer) =>
  tree.root.findAllByType(Text).map(t => [t.props.children].flat().join(''));

test('your own row is renamed, and the label is sent trimmed', async () => {
  const { tree, onRename } = await renderHome();

  await press(tree, 'Edit');
  const input = tree.root.findByType(TextInput);
  expect(input.props.value).toBe('iPhone');

  await act(() => input.props.onChangeText('  Hour phone  '));
  await act(() => tree.root.findByType(TextInput).props.onSubmitEditing());
  expect(onRename).toHaveBeenCalledWith('Hour phone');
  expect(tree.root.findAllByType(TextInput)).toHaveLength(0);
});

test('other rows can be paired', async () => {
  const { tree, onPair } = await renderHome();
  await press(tree, 'Pair');
  expect(onPair).toHaveBeenCalledWith('other');
});

test('sender sees the PIN digits and can cancel', async () => {
  const { tree, onClosePairing } = await renderHome({
    pairing: { step: 'showing', peer: 'other', pin: '0420', expiresAt: 0 },
  });
  expect(texts(tree)).toEqual(
    expect.arrayContaining(['Pair with Laptop', '0', '4', '2', '0', '0s left']),
  );
  // No second pairing while one is open.
  expect(texts(tree)).not.toContain('pair');
  await press(tree, 'Cancel');
  expect(onClosePairing).toHaveBeenCalledWith('other');
});

test('receiver types the PIN; only 4 digits are sent', async () => {
  const { tree, onRedeemPin } = await renderHome({
    pairing: { step: 'entering', peer: 'other', attemptsLeft: 2 },
  });
  expect(texts(tree)).toContain('Wrong PIN, 2 tries left.');
  const field = () => tree.root.findByProps({ accessibilityLabel: 'PIN' });

  await act(() => field().props.onChangeText('04a2'));
  expect(field().props.value).toBe('042');
  await press(tree, 'Pair');
  expect(onRedeemPin).not.toHaveBeenCalled();

  await act(() => field().props.onChangeText('0420'));
  await press(tree, 'Pair');
  expect(onRedeemPin).toHaveBeenCalledWith('other', '0420');
});

test('shows why a pairing ended', async () => {
  const { tree } = await renderHome({
    pairing: { step: 'failed', peer: 'other', reason: 'cancelled' },
  });
  expect(texts(tree)).toContain('Laptop cancelled.');
});

const transferView = (over: Partial<TransferView>): TransferView => ({
  id: 't1',
  peer: 'other',
  direction: 'out',
  files: [{ fileId: 'f1', name: 'photo.jpg', size: 2048, mime: 'image/jpeg' }],
  totalBytes: 2048,
  status: 'done',
  percent: 100,
  speed: 0,
  ...over,
});

test('finished transfers live behind the bell, not on Home', async () => {
  const onDismiss = jest.fn();
  const transfer = {
    list: [
      transferView({}),
      transferView({ id: 't2', status: 'declined' }),
      transferView({ id: 't3', status: 'sending', percent: 40 }),
    ],
    onSend: jest.fn(),
    onAccept: jest.fn(),
    onDecline: jest.fn(),
    onCancel: jest.fn(),
    onResume: jest.fn(),
    onDismiss,
  };
  const { tree } = await renderHome({ transfer });

  // Home keeps the one in progress, not the two finished ones.
  expect(texts(tree).some(t => t.includes('40%'))).toBe(true);
  expect(texts(tree).some(t => t.includes('verified'))).toBe(false);

  const byLabel = (label: string) =>
    tree.root.findAll(
      n => n.props.accessibilityLabel === label && n.props.onPress,
    )[0];
  const bell = byLabel('Notifications, 2 finished transfers');
  expect(texts(tree)).toContain('2'); // the badge
  await act(() => bell.props.onPress());
  expect(texts(tree)).toContain('Notifications');
  expect(texts(tree).some(t => t.includes('Sent and verified'))).toBe(true);

  await act(() => byLabel('Clear to laptop, photo.jpg').props.onPress());
  expect(onDismiss).toHaveBeenCalledWith('t1');
  await act(() => byLabel('Clear all 2 notifications').props.onPress());
  expect(onDismiss).toHaveBeenCalledWith('t2');
});

test('a finished transfer keeps the device name after that device leaves', async () => {
  const transfer = {
    list: [transferView({ peerLabel: 'Laptop' })],
    onSend: jest.fn(),
    onAccept: jest.fn(),
    onDecline: jest.fn(),
    onCancel: jest.fn(),
    onResume: jest.fn(),
    onDismiss: jest.fn(),
  };
  // The room only knows this device now; the transfer's own label must win.
  const { tree } = await renderHome({ peers: [peers[0]], transfer });

  const bell = tree.root.findAll(
    n =>
      n.props.accessibilityLabel === 'Notifications, 1 finished transfer' &&
      n.props.onPress,
  )[0];
  await act(() => bell.props.onPress());

  expect(texts(tree)).toContain('To Laptop');
  expect(texts(tree)).not.toContain('To Other device');
});

test('an interrupted transfer stays on Home with Resume first, not in the bell', async () => {
  const transfer = {
    list: [
      transferView({ status: 'interrupted', percent: 48 }),
      transferView({ id: 't2', direction: 'in', status: 'interrupted' }),
    ],
    onSend: jest.fn(),
    onAccept: jest.fn(),
    onDecline: jest.fn(),
    onCancel: jest.fn(),
    onResume: jest.fn(),
    onDismiss: jest.fn(),
  };
  const { tree } = await renderHome({ transfer });

  expect(texts(tree)).toContain('Interrupted · resumes when Laptop is back');
  expect(texts(tree)).toContain('Interrupted · waiting for Laptop');
  expect(texts(tree).some(t => t.includes('48%'))).toBe(true);
  const has = (label: string) =>
    tree.root.findAll(n => n.props.accessibilityLabel === label).length > 0;
  // Only the sender, who has the file, can resume.
  expect(has('Resume transfer to laptop')).toBe(true);
  expect(has('Resume transfer from laptop')).toBe(false);
  expect(has('Cancel transfer from laptop')).toBe(true);

  await press(tree, 'Resume');
  expect(transfer.onResume).toHaveBeenCalledWith('t1');
  expect(texts(tree).some(t => t.includes('Notifications, '))).toBe(false);
});

test('a trusted device has the Trusted badge beside its name; you never do', async () => {
  const twoDevices: Peer[] = [
    { ...peer, deviceUuid: 'u-me', id: 'me', label: 'iPhone', platform: 'ios' },
    {
      ...peer,
      deviceUuid: 'u-laptop',
      id: 'other',
      label: 'Laptop',
      platform: 'macos',
    },
  ];
  const entry = {
    label: 'x',
    platform: 'ios' as const,
    pairedAt: 0,
    lastUsedAt: 0,
  };
  const { tree } = await renderHome({
    peers: twoDevices,
    trusted: { 'u-laptop': entry, 'u-me': entry },
  });
  expect(texts(tree).filter(t => t === 'Trusted')).toHaveLength(1);
  expect(texts(tree).some(t => t.includes('· trusted'))).toBe(false);
});

test('before the first device list it shows it is looking, not "0 devices"', async () => {
  const { tree } = await renderHome({ peers: [], selfId: undefined });
  expect(texts(tree)).toContain('Looking for devices on this Wi-Fi…');
  // The section heading hides its count while loading.
  expect(texts(tree)).not.toContain('0');

  await act(() =>
    tree.update(
      <HomeScreen
        peers={peers}
        selfId="me"
        trusted={{}}
        onRename={jest.fn()}
        onPair={jest.fn()}
        onRedeemPin={jest.fn()}
        onClosePairing={jest.fn()}
      />,
    ),
  );
  expect(texts(tree)).not.toContain('Looking for devices on this Wi-Fi…');
});

test('a failed connection shows the error instead of loading forever', async () => {
  const { tree } = await renderHome({
    peers: [],
    selfId: undefined,
    error: 'Could not reach the server',
  });
  expect(texts(tree)).not.toContain('Looking for devices on this Wi-Fi…');
  expect(texts(tree)).toContain('Could not reach the server');
});

test('pull-to-refresh asks the room once and keeps the spinner until it settles', async () => {
  let settle!: () => void;
  const refresh = jest.fn(
    () => new Promise<void>(resolve => (settle = resolve)),
  );
  const { tree } = await renderHome({ refresh });
  const control = () => tree.root.findByType(ScrollView).props.refreshControl;

  expect(control().props.accessibilityLabel).toBe('Refresh devices');
  expect(control().props.refreshing).toBe(false);

  act(() => {
    control().props.onRefresh();
  });
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(control().props.refreshing).toBe(true);

  // A second pull while the first is still running is ignored.
  act(() => {
    control().props.onRefresh();
  });
  expect(refresh).toHaveBeenCalledTimes(1);

  await act(async () => {
    settle();
    await Promise.resolve();
  });
  expect(control().props.refreshing).toBe(false);
});

test('no pull-to-refresh without a refresh handler', async () => {
  const { tree } = await renderHome();
  expect(tree.root.findByType(ScrollView).props.refreshControl).toBeUndefined();
});

test('a failed refresh stops the spinner', async () => {
  let fail!: (e: Error) => void;
  const refresh = jest.fn(
    () => new Promise<void>((_, reject) => (fail = reject)),
  );
  const { tree } = await renderHome({ refresh });
  const control = () => tree.root.findByType(ScrollView).props.refreshControl;

  act(() => {
    control().props.onRefresh();
  });
  expect(control().props.refreshing).toBe(true);

  // The room reports the failure in its own `error`; the spinner just stops.
  await act(async () => {
    fail(new Error('offline'));
    await Promise.resolve();
  });
  expect(control().props.refreshing).toBe(false);
});

test('a pull after a refresh resolves asks the room again', async () => {
  const refresh = jest.fn(() => Promise.resolve());
  const { tree } = await renderHome({ refresh });
  const control = () => tree.root.findByType(ScrollView).props.refreshControl;

  await act(async () => {
    control().props.onRefresh();
  });
  expect(refresh).toHaveBeenCalledTimes(1);

  await act(async () => {
    control().props.onRefresh();
  });
  expect(refresh).toHaveBeenCalledTimes(2);
});

test('a pull after a refresh fails asks the room again', async () => {
  const refresh = jest.fn(() => Promise.reject(new Error('offline')));
  const { tree } = await renderHome({ refresh });
  const control = () => tree.root.findByType(ScrollView).props.refreshControl;

  await act(async () => {
    control().props.onRefresh();
  });
  expect(refresh).toHaveBeenCalledTimes(1);

  await act(async () => {
    control().props.onRefresh();
  });
  expect(refresh).toHaveBeenCalledTimes(2);
});
