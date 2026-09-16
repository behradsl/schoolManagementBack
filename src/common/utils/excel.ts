import * as ExcelJS from 'exceljs';
import { cellToString } from './jalali';

export async function createWorkbookBuffer(
  sheetName: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>> = [],
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(sheetName);
  sheet.columns = headers.map((header) => ({
    header,
    width: Math.max(18, header.length + 8),
  }));
  sheet.getRow(1).font = { bold: true };
  sheet.getRow(1).alignment = { horizontal: 'right' };
  for (const row of rows) {
    sheet.addRow(row);
  }
  const buf = await workbook.xlsx.writeBuffer();
  return Buffer.from(buf);
}

export async function readSheetRows(buffer: Buffer): Promise<Record<string, string>[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) return [];
  const headerRow = sheet.getRow(1);
  const headers: string[] = [];
  headerRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
    headers[colNumber] = cellToString(cell.value).replace(/\s+/g, ' ').trim();
  });
  const records: Record<string, string>[] = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const record: Record<string, string> = {};
    let empty = true;
    headers.forEach((header, colNumber) => {
      if (!header) return;
      const value = cellToString(row.getCell(colNumber).value);
      record[header] = value;
      if (value) empty = false;
    });
    if (!empty) records.push(record);
  });
  return records;
}

export function pick(record: Record<string, string>, aliases: string[]): string {
  for (const alias of aliases) {
    if (record[alias] !== undefined && record[alias] !== '') {
      return record[alias];
    }
  }
  return '';
}

export const STUDENT_EXCEL_HEADERS = [
  'نام',
  'نام خانوادگی',
  'شماره دانش‌آموزی',
  'شماره تماس',
  'کد ملی',
  'تاریخ تولد',
  'نام پدر',
  'نام خانوادگی پدر',
  'شماره تماس پدر',
  'نام مادر',
  'نام خانوادگی مادر',
  'شماره تماس مادر',
  'آدرس',
  'نام کفیل',
  'نام خانوادگی کفیل',
  'نسبت کفیل',
  'شماره تماس کفیل',
  'آدرس کفیل',
];

export const TEACHER_EXCEL_HEADERS = [
  'نام',
  'نام خانوادگی',
  'شماره تماس',
  'کد پرسنلی',
  'رشته تدریس',
];
