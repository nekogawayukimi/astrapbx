/** Jours fériés français, recalculés pour chaque année (EF-51). */
function easterSunday(year: number): Date {
  // Algorithme de Meeus/Jones/Butcher
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400000);

export interface Holiday { date: string; name: string }

export function frenchHolidays(year: number): Holiday[] {
  const easter = easterSunday(year);
  const fixed = (m: number, d: number) => iso(new Date(Date.UTC(year, m - 1, d)));
  return [
    { date: fixed(1, 1), name: "Jour de l'an" },
    { date: iso(addDays(easter, 1)), name: 'Lundi de Pâques' },
    { date: fixed(5, 1), name: 'Fête du travail' },
    { date: fixed(5, 8), name: 'Victoire 1945' },
    { date: iso(addDays(easter, 39)), name: 'Ascension' },
    { date: iso(addDays(easter, 50)), name: 'Lundi de Pentecôte' },
    { date: fixed(7, 14), name: 'Fête nationale' },
    { date: fixed(8, 15), name: 'Assomption' },
    { date: fixed(11, 1), name: 'Toussaint' },
    { date: fixed(11, 11), name: 'Armistice 1918' },
    { date: fixed(12, 25), name: 'Noël' },
  ];
}
