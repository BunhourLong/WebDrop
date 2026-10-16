import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStack } from 'navigation';
import TransferDetailScreen from './TransferDetailScreen';

/** One transfer's files, pushed from a device's history. */
export default function TransferDetailContainer({
  route,
  navigation,
}: NativeStackScreenProps<RootStack, 'TransferDetail'>) {
  return (
    <TransferDetailScreen
      transfer={route.params.transfer}
      onBack={navigation.goBack}
    />
  );
}
