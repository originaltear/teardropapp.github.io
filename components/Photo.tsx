/**
 * Every photo in the app: faces and the pictures on cries.
 *
 * Kept on the phone once seen, so they are there without a connection. That is
 * also why forgetPhotos runs when someone logs out: the next person must not
 * find them. A cry made private gets a new address, so its old picture is never
 * asked for again (lib/storage.ts).
 */
import { Image, type ImageStyle } from 'expo-image';
import type { StyleProp } from 'react-native';

export function Photo({ uri, style, fit = 'cover', fade = 150 }: {
  uri: string;
  style?: StyleProp<ImageStyle>;
  fit?: 'cover' | 'contain';
  /** Milliseconds. 0 where the photo is already on the phone. */
  fade?: number;
}) {
  return (
    <Image
      source={{ uri }}
      style={style}
      contentFit={fit}
      transition={fade}
      // A row used again for someone else must not show the last face first.
      recyclingKey={uri}
      // One that is on the phone already need not be stored twice.
      cachePolicy={/^https?:/i.test(uri) ? 'disk' : 'memory'}
      accessibilityIgnoresInvertColors
    />
  );
}

export function forgetPhotos(): void {
  Image.clearMemoryCache().catch(() => {});
  Image.clearDiskCache().catch(() => {});
}
