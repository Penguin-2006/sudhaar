export function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export function daysInMonth(year, month) {
  if (month < 1 || month > 12) throw new RangeError("month must be 1-12");
  if (month === 2 && isLeapYear(year)) return 29;
  return DAYS[month - 1];
}
