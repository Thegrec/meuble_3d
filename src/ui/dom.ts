/** Petits utilitaires DOM. */
export function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément introuvable : #${id}`);
  return el;
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & Record<string, unknown> = {},
  ...children: (Node | string | null | undefined)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'className') el.className = String(v);
    else if (k.startsWith('data-')) el.setAttribute(k, String(v));
    else (el as unknown as Record<string, unknown>)[k] = v;
  }
  for (const c of children) if (c !== null && c !== undefined) el.append(c);
  return el;
}

const NUMBER_RE = /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/;

/**
 * Lit un nombre saisi : chiffres, signe, une virgule ou un point décimal, espaces (milliers).
 * Tout le reste (vide, « 0x10 », « 1e3 », « Infinity », unités…) donne NaN.
 */
export function parseNumber(s: string): number {
  const t = s.replace(/[\s\u00a0\u202f]/g, '');
  if (!NUMBER_RE.test(t)) return NaN;
  return Number(t.replace(',', '.'));
}

/** Le focus est-il dans un champ de saisie ? (pour ne pas intercepter les raccourcis) */
export function isTyping(e: Event): boolean {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  const tag = t.tagName;
  if (tag === 'INPUT') {
    // Cases à cocher, boutons radio, boutons… : les raccourcis restent actifs.
    const type = (t as HTMLInputElement).type;
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(type);
  }
  return tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
}
