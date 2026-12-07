/** Display helpers shared by transaction screens. */
export const money = (n: number | string | null | undefined) =>
  Number(n ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const qtyFmt = (n: number | string | null | undefined) =>
  Number(n ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 3 });

export const dateFmt = (s: string | Date | null | undefined) => (s ? new Date(s).toLocaleDateString('en-IN', { timeZone: 'UTC' }) : '');

/** yyyy-mm-dd for <input type="date">, from an ISO string or Date. */
export const isoDay = (s: string | Date | null | undefined) => (s ? new Date(s).toISOString().slice(0, 10) : '');

export const todayIso = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())).toISOString().slice(0, 10);
};
