import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class SmsService {
  private readonly logger = new Logger(SmsService.name);

  constructor(private config: ConfigService) {}

  async send(phone: string | null | undefined, message: string) {
    if (!phone) return { sent: false, reason: 'شماره تماس موجود نیست' };
    const masked = phone.replace(/\d(?=\d{4})/g, '*');
    const provider = this.config.get<string>('SMS_PROVIDER', 'console');
    if (provider === 'kavenegar') {
      const apiKey = this.config.get<string>('KAVENEGAR_API_KEY');
      const sender = this.config.get<string>('KAVENEGAR_SENDER', '');
      if (!apiKey) return { sent: false, reason: 'کلید وب‌سرویس پیامک تنظیم نشده' };
      const url = new URL(`https://api.kavenegar.com/v1/${apiKey}/sms/send.json`);
      url.searchParams.set('receptor', phone);
      url.searchParams.set('sender', sender);
      url.searchParams.set('message', message);
      const response = await fetch(url);
      if (!response.ok) {
        this.logger.error(`sms failed provider=kavenegar to=${masked} status=${response.status}`);
        return { sent: false, reason: 'ارسال پیامک ناموفق بود' };
      }
      this.logger.log(`sms sent provider=kavenegar to=${masked}`);
      return { sent: true };
    }
    this.logger.log(`sms console to=${masked}`);
    return { sent: true, provider: 'console' };
  }
}
