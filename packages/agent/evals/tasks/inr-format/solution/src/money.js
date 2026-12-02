export function formatINR(amount) {
  const fixed = Math.abs(amount).toFixed(2);
  const [whole, paise] = fixed.split(".");
  const last3 = whole.slice(-3);
  const rest = whole.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${last3}` : last3;
  return `${amount < 0 ? "-" : ""}₹${grouped}.${paise}`;
}
