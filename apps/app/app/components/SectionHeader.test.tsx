import ReactTestRenderer, { act } from 'react-test-renderer';
import { Text } from 'react-native';
import _styles from '@styles';
import SectionHeader from './SectionHeader';

let tree!: ReactTestRenderer.ReactTestRenderer;
afterEach(() => act(() => tree.unmount()));

test('the count is big (History style) and read with its title', async () => {
  await act(() => {
    tree = ReactTestRenderer.create(
      <SectionHeader title="Devices on this network" count={2} />,
    );
  });
  const [title, count] = tree.root.findAllByType(Text);
  expect(title.props.children).toBe('Devices on this network');
  expect(count.props.children).toBe(2);
  expect(count.props.style).toBe(_styles.textFiles);
  expect(
    tree.root.findAll(
      n => n.props.accessibilityLabel === 'Devices on this network, 2',
    ).length,
  ).toBeGreaterThan(0);
});
