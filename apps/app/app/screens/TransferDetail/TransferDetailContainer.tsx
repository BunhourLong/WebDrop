import { useState } from 'react';
import { Platform } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { loadHistory, type TransferEntry } from '@webdrop/client';
import type { RootStack } from 'navigation';
import { placeOf, savedFiles, showFolder } from 'services/files/save';
import { storage } from 'services/storage/storage';
import TransferDetailScreen from './TransferDetailScreen';

/** One transfer from local history, pushed from a history row. */
export default function TransferDetailContainer({
  route,
  navigation,
}: NativeStackScreenProps<RootStack, 'TransferDetail'>) {
  const { id } = route.params;
  const [transfer] = useState(() =>
    loadHistory(storage).find(
      (e): e is TransferEntry => e.kind === 'transfer' && e.id === id,
    ),
  );
  const [saved] = useState(() =>
    Object.fromEntries(
      Object.entries(savedFiles(storage, id)).map(([offered, at]) => [
        offered,
        {
          where: `${at.name === offered ? 'In' : `As ${at.name} in`} ${placeOf(at.folder)}`,
          folder: at.folder,
        },
      ]),
    ),
  );
  return (
    <TransferDetailScreen
      transfer={transfer}
      saved={saved}
      onShow={
        Platform.OS === 'ios'
          ? folder => {
              showFolder(folder).catch(() => {});
            }
          : undefined
      }
      onBack={navigation.goBack}
    />
  );
}
