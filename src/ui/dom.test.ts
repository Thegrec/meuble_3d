import { describe, expect, it } from 'vitest';
import { parseNumber } from './dom';

describe('parseNumber (saisie en mm)', () => {
  it('point et virgule décimale', () => {
    expect(parseNumber('12.5')).toBe(12.5);
    expect(parseNumber('12,5')).toBe(12.5);
  });
  it('espaces (y compris séparateur de milliers et insécable)', () => {
    expect(parseNumber('  600 ')).toBe(600);
    expect(parseNumber('1 200')).toBe(1200);
    expect(parseNumber('1 200,5')).toBe(1200.5);
  });
  it('négatifs', () => {
    expect(parseNumber('-12,5')).toBe(-12.5);
  });
  it('saisies invalides → NaN', () => {
    for (const s of ['abc', '12mm', '1,2,3', '1.000,5', '--1']) expect(parseNumber(s)).toBeNaN();
  });
  // Corrigé (bug testeur 2) : une saisie vide est invalide.
  it('une saisie vide est invalide (NaN), pas 0', () => {
    expect(parseNumber('')).toBeNaN();
    expect(parseNumber('   ')).toBeNaN();
  });
  // Corrigé (bug testeur 8) : les notations JavaScript sont refusées.
  it('refuse les notations hexadécimales, exponentielles et Infinity', () => {
    for (const s of ['0x10', '1e3', 'Infinity', '-Infinity', '0b101', '+', '.', ',']) expect(parseNumber(s)).toBeNaN();
  });
  it('accepte « .5 », « 12. », « +3 »', () => {
    expect(parseNumber('.5')).toBe(0.5);
    expect(parseNumber('12.')).toBe(12);
    expect(parseNumber('+3')).toBe(3);
  });
});
