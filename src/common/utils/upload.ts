import { BadRequestException } from '@nestjs/common';
import { memoryStorage } from 'multer';

const EXCEL_MIME = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/octet-stream',
]);

export const excelMulterOptions = {
  storage: memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (
    _req: unknown,
    file: Express.Multer.File,
    cb: (error: Error | null, accept: boolean) => void,
  ) => {
    const name = (file.originalname || '').toLowerCase();
    const mimeOk = EXCEL_MIME.has(file.mimetype);
    const extOk = name.endsWith('.xlsx') || name.endsWith('.xls');
    if (!mimeOk && !extOk) {
      cb(new BadRequestException('فقط فایل اکسل (.xlsx) مجاز است'), false);
      return;
    }
    cb(null, true);
  },
};

export function excelBuffer(file?: Express.Multer.File) {
  if (!file?.buffer) {
    throw new BadRequestException('فایل اکسل ارسال نشده است');
  }
  return file.buffer;
}
