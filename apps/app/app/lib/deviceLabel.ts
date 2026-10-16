/**
 * The first label: the phone's model on Android ("Pixel 8"), iPhone or iPad
 * on iOS. Only a new identity uses it; a saved one keeps its label.
 * `constants` is `Platform.constants`, whose fields differ per OS.
 */
export function defaultLabel(os: string, constants: object): string {
  const { Model, interfaceIdiom } = constants as {
    Model?: string;
    interfaceIdiom?: string;
  };
  if (os === 'ios') return interfaceIdiom === 'pad' ? 'iPad' : 'iPhone';
  return Model?.trim().slice(0, 40) || 'Android phone'; // labelSchema
}
