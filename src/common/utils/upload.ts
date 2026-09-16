import { BadRequestException } from '@nestjs/common';
import { memoryStorage } from 'multer';

export const excelMulterOptions = {
  storage: memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
};

export function excelBuffer(file?: Express.Multer.File) {
  if (!file?.buffer) {
    throw new BadRequestException('فایل اکسل ارسال نشده است');
  }
  return file.buffer;
}
