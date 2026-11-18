import * as jalaali from 'jalaali-js';

const JALALI_RE = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/;

export function parseJalali(value: string): Date {
  const match = value.trim().replace(/[۰-۹]/g, (d) =>
    String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)),
  ).match(JALALI_RE);
  if (!match) {
    throw new Error(`تاریخ شمسی نامعتبر است: ${value}`);
  }
  const jy = Number(match[1]);
  const jm = Number(match[2]);
  const jd = Number(match[3]);
  if (!jalaali.isValidJalaaliDate(jy, jm, jd)) {
    throw new Error(`تاریخ شمسی نامعتبر است: ${value}`);
  }
  const g = jalaali.toGregorian(jy, jm, jd);
  return new Date(Date.UTC(g.gy, g.gm - 1, g.gd));
}

export function tryParseJalali(value?: string | null): Date | null {
  if (!value || !String(value).trim()) return null;
  return parseJalali(String(value));
}

export function formatJalali(date: Date | string | null | undefined): string | null {
  if (!date) return null;
  const d = typeof date === 'string' ? new Date(date) : date;
  const j = jalaali.toJalaali(
    d.getUTCFullYear(),
    d.getUTCMonth() + 1,
    d.getUTCDate(),
  );
  return `${j.jy}/${String(j.jm).padStart(2, '0')}/${String(j.jd).padStart(2, '0')}`;
}

export function jalaliInfo(date: Date) {
  const j = jalaali.toJalaali(
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    date.getUTCDate(),
  );
  const isLeap = jalaali.isLeapJalaaliYear(j.jy);
  const yearLength = isLeap ? 366 : 365;
  let dayOfYear = j.jd;
  for (let m = 1; m < j.jm; m += 1) {
    dayOfYear += jalaali.jalaaliMonthLength(j.jy, m);
  }
  return {
    year: j.jy,
    month: j.jm,
    day: j.jd,
    isLeap,
    yearLength,
    dayOfYear,
    formatted: formatJalali(date) as string,
  };
}

export function diffUtcDays(from: Date, to: Date): number {
  const a = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate());
  const b = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate());
  return Math.round((b - a) / 86400000);
}

export function cycleDayForDate(
  startDate: Date,
  startCycleDay: number,
  dayCount: number,
  date: Date,
): number {
  const diff = diffUtcDays(startDate, date);
  if (diff < 0) return -1;
  return ((diff + startCycleDay - 1) % dayCount) + 1;
}

export function excelCellToJalaliDate(value: unknown): Date | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return new Date(
      Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()),
    );
  }
  if (typeof value === 'number') {
    const excelEpoch = new Date(Date.UTC(1899, 11, 30));
    const converted = new Date(excelEpoch.getTime() + value * 86400000);
    return new Date(
      Date.UTC(
        converted.getUTCFullYear(),
        converted.getUTCMonth(),
        converted.getUTCDate(),
      ),
    );
  }
  const text = String(value).trim();
  if (!text) return null;
  return parseJalali(text);
}

export function jalaliMonthKey(date: Date) {
  const info = jalaliInfo(date);
  return `${info.year}/${String(info.month).padStart(2, '0')}`;
}

export function previousJalaliMonth(date: Date) {
  const info = jalaliInfo(date);
  if (info.month === 1) return `${info.year - 1}/12`;
  return `${info.year}/${String(info.month - 1).padStart(2, '0')}`;
}

export function jalaliMonthBounds(monthKey: string) {
  const match = monthKey.trim().match(/^(\d{4})\/(\d{1,2})$/);
  if (!match) {
    throw new Error(`ماه شمسی نامعتبر است: ${monthKey}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12 || !jalaali.isValidJalaaliDate(year, month, 1)) {
    throw new Error(`ماه شمسی نامعتبر است: ${monthKey}`);
  }
  const length = month <= 6 ? 31 : month <= 11 ? 30 : jalaali.isLeapJalaaliYear(year) ? 30 : 29;
  const key = `${year}/${String(month).padStart(2, '0')}`;
  return {
    key,
    start: parseJalali(`${year}/${month}/1`),
    end: parseJalali(`${year}/${month}/${length}`),
  };
}

export function cellToString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return formatJalali(value) ?? '';
  return String(value).trim();
}
