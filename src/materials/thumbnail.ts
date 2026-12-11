/** Vignette 128 px (PNG) et teinte moyenne d'une image, via canvas. */
export const THUMB_SIZE = 128;

export function mimeOf(name: string): string {
  return /\.png$/i.test(name) ? 'image/png' : 'image/jpeg';
}

export function bytesToBlob(bytes: Uint8Array, name: string): Blob {
  return new Blob([bytes.slice().buffer as ArrayBuffer], { type: mimeOf(name) });
}

/** Décode une image (createImageBitmap, avec repli <img> + URL blob). */
async function decode(bytes: Uint8Array, name: string): Promise<CanvasImageSource & { width: number; height: number }> {
  const blob = bytesToBlob(bytes, name);
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(blob);
    } catch {
      // repli ci-dessous
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function makeThumbnail(bytes: Uint8Array, name: string): Promise<{ png: Uint8Array; tint: string }> {
  const img = await decode(bytes, name);
  const canvas = document.createElement('canvas');
  canvas.width = THUMB_SIZE;
  canvas.height = THUMB_SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  // Recadrage « cover » centré.
  const s = Math.min(img.width, img.height);
  ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, THUMB_SIZE, THUMB_SIZE);
  if ('close' in img && typeof img.close === 'function') img.close();
  const data = ctx.getImageData(0, 0, THUMB_SIZE, THUMB_SIZE).data;
  let r = 0, g = 0, b = 0;
  const n = data.length / 4;
  for (let i = 0; i < data.length; i += 4) { r += data[i]; g += data[i + 1]; b += data[i + 2]; }
  const hex = (v: number) => Math.round(v / n).toString(16).padStart(2, '0');
  const tint = `#${hex(r)}${hex(g)}${hex(b)}`;
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((bl) => (bl ? resolve(bl) : reject(new Error('Encodage PNG impossible.'))), 'image/png');
  });
  return { png: new Uint8Array(await blob.arrayBuffer()), tint };
}
