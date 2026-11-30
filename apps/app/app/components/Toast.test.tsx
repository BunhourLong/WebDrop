import ReactTestRenderer, { act } from 'react-test-renderer';
import { AccessibilityInfo, Text } from 'react-native';
import Toast, { ACTION_TOAST_MS, TOAST_MS } from './Toast';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 20, bottom: 0, left: 0, right: 0 }),
}));

let tree!: ReactTestRenderer.ReactTestRenderer;
afterEach(() => {
  act(() => tree.unmount());
  jest.useRealTimers();
});

test('shows the message, announces it, and hides itself after TOAST_MS', async () => {
  jest.useFakeTimers();
  const announce = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => {});
  const onHide = jest.fn();
  await act(() => {
    tree = ReactTestRenderer.create(
      <Toast message="Sent photo.jpg to adasd" onHide={onHide} />,
    );
  });
  const texts = tree.root.findAllByType(Text).map(t => t.props.children);
  expect(texts).toContain('Sent photo.jpg to adasd');
  expect(announce).toHaveBeenCalledWith('Sent photo.jpg to adasd');

  act(() => jest.advanceTimersByTime(TOAST_MS - 1));
  expect(onHide).not.toHaveBeenCalled();
  act(() => jest.advanceTimersByTime(1));
  expect(onHide).toHaveBeenCalledTimes(1);
});

test('renders nothing without a message', async () => {
  await act(() => {
    tree = ReactTestRenderer.create(<Toast onHide={jest.fn()} />);
  });
  expect(tree.toJSON()).toBeNull();
});

test('a button: pressing it acts and hides; it stays up longer', async () => {
  jest.useFakeTimers();
  jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => {});
  const onPress = jest.fn();
  const onHide = jest.fn();
  await act(() => {
    tree = ReactTestRenderer.create(
      <Toast
        message="Saved a.txt"
        action={{ label: 'Show in Files', onPress }}
        onHide={onHide}
      />,
    );
  });
  act(() => jest.advanceTimersByTime(TOAST_MS));
  expect(onHide).not.toHaveBeenCalled(); // still up past the usual time
  const button = tree.root.findByProps({ accessibilityRole: 'button' });
  act(() => button.props.onPress());
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(onHide).toHaveBeenCalledTimes(1);
  expect(ACTION_TOAST_MS).toBeGreaterThan(TOAST_MS);
});
