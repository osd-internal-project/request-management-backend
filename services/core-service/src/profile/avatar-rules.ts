/**
 * What a profile picture may be. The browser crops to a square before it
 * uploads, so what arrives is small; the limit is a ceiling, not a target.
 */
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

export const AVATAR_EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
} as const;

export type AvatarMimeType = keyof typeof AVATAR_EXTENSIONS;

/**
 * The image type the bytes themselves declare, or null.
 *
 * Read from the file's signature rather than the upload's `mimetype`, which is
 * whatever the caller typed: the picture is served back inline under this
 * type, so a script renamed `.png` must not get that far.
 */
export function sniffAvatarType(bytes: Buffer): AvatarMimeType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    bytes.toString('latin1', 0, 4) === 'RIFF' &&
    bytes.toString('latin1', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}
