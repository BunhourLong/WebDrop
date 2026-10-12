/**
 * Firestore for the native app.
 *
 * Stub — install with (native: rebuild after):
 *   npm i -w @webdrop/app @react-native-firebase/app @react-native-firebase/firestore
 * then:
 *   import { getFirestore } from '@react-native-firebase/firestore';
 *
 * Config is not in env: it comes from the Firebase console's native files,
 * android/app/google-services.json (+ the com.google.gms.google-services
 * Gradle plugin) and ios/WebDrop/GoogleService-Info.plist. Both are
 * public-safe; Firestore security rules guard the data. Never ship a
 * service-account (Admin SDK) key in the app.
 */
export function getFirestoreClient(): never {
  throw new Error('firebase/client: not implemented');
}
