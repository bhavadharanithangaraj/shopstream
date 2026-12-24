const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

/** 1999 → "$19.99" (prices are integer cents everywhere). */
export const formatMoney = (cents: number) => money.format(cents / 100);

export const formatDate = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export const shortId = (id: string) => `#${id.slice(-6).toUpperCase()}`;
