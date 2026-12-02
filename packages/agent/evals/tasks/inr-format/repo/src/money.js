export function formatINR(amount) {
  const fixed = Math.abs(amount).toFixed(2);
  const [whole, paise] = fixed.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${amount < 0 ? "-" : ""}₹${grouped}.${paise}`;
}
