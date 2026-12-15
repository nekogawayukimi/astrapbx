import { describe, it, expect } from 'vitest';
import { frenchHolidays, findFeatureCodeConflicts, defaultFeatureCodes, destinationSchema, extensionSchema, can, builtinRoles } from '../src/index.js';

describe('jours fériés', () => {
  it('calcule Pâques et Pentecôte 2027', () => {
    const h = frenchHolidays(2027);
    expect(h.find((x) => x.name === 'Lundi de Pâques')?.date).toBe('2027-03-29');
    expect(h.find((x) => x.name === 'Ascension')?.date).toBe('2027-05-06');
    expect(h.find((x) => x.name === 'Lundi de Pentecôte')?.date).toBe('2027-05-17');
    expect(h).toHaveLength(11);
  });
});

describe('codes étoile', () => {
  it('détecte un conflit avec une extension', () => {
    const codes = defaultFeatureCodes.map((c) => ({ key: c.key, code: c.code }));
    const c = findFeatureCodeConflicts(codes, ['201', '700']);
    expect(c.some((x) => x.key === 'park' && x.conflictsWith === '700')).toBe(true);
  });
  it('détecte un code dupliqué', () => {
    const c = findFeatureCodeConflicts([{ key: 'a', code: '*1' }, { key: 'b', code: '*1' }], []);
    expect(c).toHaveLength(1);
  });
});

describe('schémas', () => {
  it('refuse une destination file sans id', () => {
    expect(destinationSchema.safeParse({ type: 'queue' }).success).toBe(false);
    expect(destinationSchema.safeParse({ type: 'queue', id: 3 }).success).toBe(true);
  });
  it('applique les valeurs par défaut d’une extension', () => {
    const e = extensionSchema.parse({ number: '207', name: 'Karim' });
    expect(e.transport).toBe('tls');
    expect(e.forwards.noAnswer.delaySec).toBe(20);
  });
  it('rôles', () => {
    const sup = builtinRoles.find((r) => r.key === 'superviseur')!.permissions;
    expect(can(sup, 'trunks', 'update')).toBe(false);
    expect(can(sup, 'queues', 'update')).toBe(true);
  });
});
