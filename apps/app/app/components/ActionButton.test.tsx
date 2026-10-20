import ReactTestRenderer, { act } from 'react-test-renderer';
import { Text } from 'react-native';
import ActionButton from './ActionButton';

let tree!: ReactTestRenderer.ReactTestRenderer;
afterEach(() => act(() => tree.unmount()));

test('a labelled button with a 48pt touch area that presses', async () => {
  const onPress = jest.fn();
  await act(() => {
    tree = ReactTestRenderer.create(
      <ActionButton
        label="Pair"
        variant="primary"
        onPress={onPress}
        accessibilityLabel="Pair with Laptop"
      />,
    );
  });
  const button = tree.root.findAll(
    n =>
      n.props.accessibilityLabel === 'Pair with Laptop' &&
      n.props.accessibilityRole === 'button',
  )[0];
  expect(button.props.accessibilityRole).toBe('button');
  // 36pt pill + 6pt slop above and below = 48pt.
  expect(button.props.hitSlop).toMatchObject({ top: 6, bottom: 6 });
  expect(tree.root.findByType(Text).props.children).toBe('Pair');
  expect(tree.root.findByType(Text).props.maxFontSizeMultiplier).toBe(1.6);
  await act(() => button.props.onPress());
  expect(onPress).toHaveBeenCalled();
});
