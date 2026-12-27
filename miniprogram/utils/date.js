// Parse API timestamps numerically: iOS must never guess a database date string.
function parseDate(value) {
  const invalid = () => new Date(NaN);
  if (Object.prototype.toString.call(value) === "[object Date]")
    return new Date(Date.prototype.getTime.call(value));
  if (typeof value === "number")
    return Number.isFinite(value) ? new Date(value) : invalid();
  if (typeof value !== "string") return invalid();
  const match = value
    .trim()
    .match(
      /^(\d{4})[-/](\d{2})[-/](\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?)?(Z|[+-]\d{2}:?\d{2})?$/i,
    );
  if (!match) return invalid();
  const year = Number(match[1]),
    month = Number(match[2]),
    day = Number(match[3]);
  const hour = Number(match[4] || 0),
    minute = Number(match[5] || 0),
    second = Number(match[6] || 0);
  const millisecond = Number((match[7] || "").padEnd(3, "0").slice(0, 3));
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  )
    return invalid();
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, millisecond);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    return invalid();
  const zone = match[8] || "Z";
  if (zone.toUpperCase() === "Z") return date;
  const digits = zone.slice(1).replace(":", ""),
    hours = Number(digits.slice(0, 2)),
    minutes = Number(digits.slice(2));
  if (hours > 23 || minutes > 59) return invalid();
  const offset = (hours * 60 + minutes) * (zone[0] === "+" ? 1 : -1);
  return new Date(date.getTime() - offset * 60000);
}
module.exports = { parseDate };
