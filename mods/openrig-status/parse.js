// OpenRouter's spend in words. Pure: no gpui, no herdr.

// Dollars, with thousands: 1994.4029 → "$1,994.40", 2000 → "$2,000".
export function dollars(v) {
  const n = Math.round((v ?? 0) * 100) / 100;
  const [whole, cents] = Math.abs(n).toFixed(2).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${n < 0 ? "-" : ""}$${grouped}${cents === "00" ? "" : `.${cents}`}`;
}

// An OpenRouter key's spend, briefly: "$5.83 total · $0 today · $1.20 this
// month" (the total only when OpenRouter said it).
export function orSpendText(or) {
  const parts = [`${dollars(or?.day)} today`, `${dollars(or?.month)} this month`];
  if (or?.total != null) parts.unshift(`${dollars(or.total)} total`);
  return parts.join(" · ");
}
