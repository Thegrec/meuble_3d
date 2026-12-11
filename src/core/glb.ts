/** Lecture minimale d'un fichier GLB (glTF 2.0 binaire) pour vérification (pure, testée). */

export interface GlbInfo {
  version: number;
  length: number;
  json: {
    asset?: { version?: string; generator?: string };
    scenes?: { nodes?: number[] }[];
    nodes?: { name?: string; mesh?: number; children?: number[]; scale?: number[]; translation?: number[]; rotation?: number[] }[];
    meshes?: { name?: string; primitives: { material?: number }[] }[];
    materials?: { name?: string; pbrMetallicRoughness?: { baseColorTexture?: { index: number } } }[];
    images?: { mimeType?: string; bufferView?: number }[];
    textures?: unknown[];
    [k: string]: unknown;
  };
  binLength: number;
}

const MAGIC = 0x46546c67; // « glTF »
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

/** Valide l'en-tête et les blocs d'un GLB ; lève une Error explicite sinon. */
export function parseGlb(bytes: Uint8Array): GlbInfo {
  if (bytes.length < 20) throw new Error('GLB trop court.');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error('En-tête GLB invalide (magique « glTF » absent).');
  const version = dv.getUint32(4, true);
  if (version !== 2) throw new Error(`Version GLB non prise en charge : ${version}.`);
  const length = dv.getUint32(8, true);
  if (length !== bytes.length) throw new Error(`Longueur GLB incohérente (${length} annoncés, ${bytes.length} reçus).`);
  const jsonLen = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== CHUNK_JSON) throw new Error('Premier bloc GLB non JSON.');
  if (20 + jsonLen > length || jsonLen % 4 !== 0) throw new Error('Bloc JSON GLB invalide.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen)));
  } catch {
    throw new Error('Bloc JSON GLB illisible.');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('Bloc JSON GLB invalide (objet attendu).');
  const json = parsed as GlbInfo['json'];
  let binLength = 0;
  const off = 20 + jsonLen;
  if (off < length) {
    if (off + 8 > length) throw new Error('Bloc binaire GLB tronqué.');
    binLength = dv.getUint32(off, true);
    if (dv.getUint32(off + 4, true) !== CHUNK_BIN) throw new Error('Second bloc GLB non binaire.');
    if (off + 8 + binLength > length) throw new Error('Bloc binaire GLB tronqué.');
  }
  return { version, length, json, binLength };
}
