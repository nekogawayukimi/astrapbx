export const fmtDuration = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
};
export const since = (ms: number) => fmtDuration((Date.now() - ms) / 1000);
export const fmtDate = (d: string | Date | null | undefined) => (d ? new Date(d).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
export const fmtDay = (d: string | Date) => new Date(d).toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit' });
export const fmtPhone = (n: string | null | undefined) => {
  if (!n) return '';
  if (n === 'anonymous') return 'anonymous';
  const fr = n.startsWith('+33') ? '0' + n.slice(3) : n;
  return /^0\d{9}$/.test(fr) ? fr.replace(/(\d{2})(?=\d)/g, '$1 ').trim() : n;
};
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('');
export const relTime = (d: string | Date | null | undefined) => {
  if (!d) return 'jamais';
  const diff = (Date.now() - new Date(d).getTime()) / 1000;
  if (diff < 60) return "à l'instant";
  if (diff < 3600) return `il y a ${Math.round(diff / 60)} min`;
  if (diff < 86400) return `il y a ${Math.round(diff / 3600)} h`;
  return `il y a ${Math.round(diff / 86400)} j`;
};
export const bytes = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(1).replace('.', ',')} Go` : `${Math.round(n / 1e6)} Mo`);
