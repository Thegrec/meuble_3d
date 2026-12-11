/**
 * Dimensions d'une image PNG ou JPEG lues dans l'en-tête, sans la décoder (pur, testé).
 * Sert à décider s'il faut réduire une texture avant de l'envoyer au GPU.
 */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  const n = bytes.length;
  // PNG : signature (8 octets) puis bloc IHDR : largeur et hauteur sur 4 octets (gros-boutiste).
  if (n >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, n);
    return { width: dv.getUint32(16), height: dv.getUint32(20) };
  }
  // JPEG : parcours des segments jusqu'à un SOFn (C0–CF sauf C4, C8, CC).
  if (n >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < n) {
      if (bytes[i] !== 0xff) return null;
      const marker = bytes[i + 1];
      if (marker === 0xff) { i++; continue; } // octets de remplissage
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      const len = (bytes[i + 2] << 8) | bytes[i + 3];
      if (len < 2) return null;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        const height = (bytes[i + 5] << 8) | bytes[i + 6];
        const width = (bytes[i + 7] << 8) | bytes[i + 8];
        return width && height ? { width, height } : null;
      }
      i += 2 + len;
    }
  }
  return null;
}

/** Taille réduite (proportions conservées) pour que le plus grand côté tienne dans `max`. */
export function fitSize(width: number, height: number, max: number): { width: number; height: number } {
  const s = Math.max(width, height);
  if (s <= max) return { width, height };
  const k = max / s;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/** Côté maximal accepté pour une image importée ou ouverte (au-delà, le décodage sature la mémoire). */
export const MAX_IMAGE_SIDE = 16384;
/** Nombre maximal de pixels accepté (2^28 ≈ 268 Mpx, soit 1 Gio décodé en RGBA). */
export const MAX_IMAGE_PIXELS = 2 ** 28;

/**
 * Vérifie, sans décoder, qu'une image PNG/JPEG a des dimensions raisonnables. Renvoie un message
 * d'erreur en français, ou null si l'image est acceptable. Une image dont on ne sait pas lire les
 * dimensions est refusée (on ne peut pas garantir que son décodage tienne en mémoire).
 */
export function checkImageDimensions(bytes: Uint8Array, label: string): string | null {
  const s = imageSize(bytes);
  if (!s) return `Image « ${label} » refusée : format non reconnu ou dimensions illisibles (JPG ou PNG attendu).`;
  if (s.width > MAX_IMAGE_SIDE || s.height > MAX_IMAGE_SIDE || s.width * s.height > MAX_IMAGE_PIXELS) {
    return `Image « ${label} » refusée : ${s.width} × ${s.height} px (maximum ${MAX_IMAGE_SIDE} px de côté et ${Math.round(MAX_IMAGE_PIXELS / 1e6)} Mpx).`;
  }
  return null;
}
