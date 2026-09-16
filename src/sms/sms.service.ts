import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class SmsService {
  constructor(private config: ConfigService) {}

  async send(phone: string | null | undefined, message: string) {
    if (!phone) return { sent: false, reason: 'شماره تماس موجود نیست' };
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
        return { sent: false, reason: 'ارسال پیامک ناموفق بود' };
      }
      return { sent: true };
    }
    console.log(`[SMS] to=${phone} message=${message}`);
    return { sent: true, provider: 'console' };
  }
}
