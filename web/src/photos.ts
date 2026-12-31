// Photos for the AI: made small on the device, which saves data and money and leaves the place data behind.

import { uuid } from './store.ts';

/** The long side that the AI looks at; more would only be sent for nothing. */
const LONG_SIDE = 1568;
const PREVIEW_SIDE = 240;
export const PHOTOS_MAX = 4;

export type Photo = { id: string; type: 'image/jpeg'; data: string; preview: string };

/** Null for a file that the browser cannot read as a picture. */
export async function readPhoto(file: File): Promise<Photo | null> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return null;
  }
  try {
    const url = shrink(bitmap, LONG_SIDE, 0.8);
    const preview = shrink(bitmap, PREVIEW_SIDE, 0.7);
    const prefix = 'data:image/jpeg;base64,';
    if (!url?.startsWith(prefix) || !preview) return null;
    return { id: uuid(), type: 'image/jpeg', data: url.slice(prefix.length), preview };
  } finally {
    bitmap.close();
  }
}

function shrink(bitmap: ImageBitmap, side: number, quality: number): string | null {
  const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) return null;
  // A see-through picture would turn black as a JPEG.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}
