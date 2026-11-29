import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const SEND_URL = 'https://rest.payamak-panel.com/api/SendSMS/SendSMS';
const DELIVERY_URL = 'https://rest.payamak-panel.com/api/SendSMS/GetDeliveries2';
const ERRORS: Record<string, string> = {
  '0': 'نام کاربری یا رمز عبور پیامک اشتباه است',
  '2': 'اعتبار پیامک کافی نیست',
  '3': 'محدودیت ارسال روزانه',
  '4': 'محدودیت حجم ارسال',
  '5': 'شماره فرستنده معتبر نیست',
  '6': 'سامانه پیامک در حال بروزرسانی است',
  '7': 'متن حاوی کلمه فیلتر شده است',
  '9': 'ارسال از خط عمومی امکان‌پذیر نیست',
  '10': 'کاربر پیامک فعال نیست',
  '11': 'پیامک ارسال نشد',
  '12': 'مدارک پنل پیامک کامل نیست',
  '14': 'متن حاوی لینک است',
  '15': 'متن چندگیرنده‌ای بدون لغو11 است',
  '16': 'شماره گیرنده یافت نشد',
  '17': 'متن پیامک خالی است',
  '18': 'شماره گیرنده نامعتبر است',
  '35': 'شماره در لیست سیاه مخابرات است',
  '-108': 'آی‌پی به دلیل تلاش ناموفق مسدود شده است',
  '-109': 'آی‌پی مجاز پیامک تنظیم نشده است',
  '-110': 'به جای رمز عبور باید کلید وب‌سرویس استفاده شود',
  '-111': 'آی‌پی درخواست نامعتبر است',
};

const DELIVERY: Record<string, string> = {
  '0': 'ارسال شده به مخابرات',
  '1': 'رسیده به گوشی',
  '2': 'نرسیده به گوشی',
  '3': 'خطای مخابراتی',
  '5': 'خطای نامشخص',
  '8': 'رسیده به مخابرات',
  '16': 'نرسیده به مخابرات',
  '35': 'لیست سیاه مخابرات',
  '100': 'نامشخص',
  '200': 'ارسال شده',
  '300': 'فیلتر شده',
  '400': 'در صف ارسال',
  '500': 'عدم پذیرش',
  '-1': 'ارسال نشده',
  '-2': 'تعداد شناسه وضعیت بیش از حد است',
  '-3': 'نام کاربری یا رمز عبور پیامک اشتباه است',
  '-10': 'دریافت وضعیت تحویل ناموفق بود',
  '-108': 'آی‌پی به دلیل تلاش ناموفق مسدود شده است',
  '-109': 'آی‌پی مجاز پیامک تنظیم نشده است',
  '-110': 'به جای رمز عبور باید کلید وب‌سرویس استفاده شود',
  '-111': 'آی‌پی درخواست نامعتبر است',
};

const ACCOUNT_DELIVERY = new Set(['-2', '-3', '-10', '-108', '-109', '-110', '-111']);

export type SmsSendResult = { sent: boolean; reason?: string; recId?: string; provider?: string };
export type SmsDeliveryResult = { code: string | null; accountError?: string };

@Injectable()
export class SmsService {
  private readonly logger = new Logger(SmsService.name);

  constructor(private config: ConfigService) {}

  live() {
    return this.config.get<string>('SMS_PROVIDER', 'console') === 'melipayamak';
  }

  async send(phone: string | null | undefined, message: string): Promise<SmsSendResult> {
    const mobile = this.mobile(phone);
    if (!mobile) return { sent: false, reason: 'شماره تماس موجود نیست' };
    if (!/^09\d{9}$/.test(mobile)) return { sent: false, reason: 'شماره موبایل معتبر نیست' };
    if (!message.trim()) return { sent: false, reason: 'متن پیامک خالی است' };
    const masked = mobile.replace(/\d(?=\d{4})/g, '*');
    const provider = this.config.get<string>('SMS_PROVIDER', 'console');
    if (provider !== 'melipayamak') {
      this.logger.log(`sms console to=${masked}`);
      return { sent: true, recId: 'console', provider: 'console' };
    }
    const username = this.config.get<string>('MELIPAYAMAK_USERNAME', '');
    const password = this.config.get<string>('MELIPAYAMAK_PASSWORD', '');
    const from = this.config.get<string>('MELIPAYAMAK_FROM', '');
    if (!username || !password || !from) return { sent: false, reason: 'تنظیمات پیامک کامل نیست' };
    const body = new URLSearchParams({ username, password, to: mobile, from, text: message, isflash: 'false' });
    const response = await fetch(SEND_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    const raw = await response.text();
    const value = this.readValue(raw);
    if (/^\d{11,}$/.test(value)) {
      this.logger.log(`sms sent provider=melipayamak to=${masked}`);
      return { sent: true, recId: value, provider: 'melipayamak' };
    }
    const code = value.endsWith('-') ? `-${value.slice(0, -1)}` : value;
    const reason = ERRORS[code] || ERRORS[value] || 'ارسال پیامک ناموفق بود';
    this.logger.error(`sms failed provider=melipayamak to=${masked} code=${value || response.status}`);
    return { sent: false, reason };
  }

  async delivery(recId: string): Promise<SmsDeliveryResult> {
    const provider = this.config.get<string>('SMS_PROVIDER', 'console');
    if (provider !== 'melipayamak') return { code: null, accountError: 'console' };
    const username = this.config.get<string>('MELIPAYAMAK_USERNAME', '');
    const password = this.config.get<string>('MELIPAYAMAK_PASSWORD', '');
    if (!username || !password) return { code: null, accountError: 'تنظیمات پیامک کامل نیست' };
    const body = new URLSearchParams({ username, password, recId });
    const response = await fetch(DELIVERY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(20000),
    });
    const value = this.normalizeCode(this.readValue(await response.text()));
    if (!value || value === 'null') return { code: null, accountError: 'گزارش تحویل برای این حساب فعال نیست' };
    if (ACCOUNT_DELIVERY.has(value)) return { code: null, accountError: DELIVERY[value] };
    this.logger.log(`sms delivery rec=${recId.slice(-6)} code=${value}`);
    return { code: value };
  }

  private mobile(phone: string | null | undefined) {
    const raw = String(phone ?? '').replace(/[^\d+]/g, '');
    if (!raw) return '';
    if (raw.startsWith('+98')) return `0${raw.slice(3)}`;
    if (raw.startsWith('98') && raw.length === 12) return `0${raw.slice(2)}`;
    if (/^9\d{9}$/.test(raw)) return `0${raw}`;
    return raw;
  }

  deliveryLabel(code: string | null | undefined) {
    if (!code) return null;
    return DELIVERY[this.normalizeCode(code)] ?? null;
  }

  private normalizeCode(value: string) {
    const text = value.trim();
    return text.endsWith('-') ? `-${text.slice(0, -1)}` : text;
  }

  private readValue(raw: string) {
    const text = raw.trim();
    if (!text) return '';
    try {
      const parsed = JSON.parse(text) as unknown;
      if (typeof parsed === 'string' || typeof parsed === 'number') return String(parsed).trim();
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const row = parsed as Record<string, unknown>;
        if ('Value' in row || 'value' in row) {
          const value = row.Value ?? row.value;
          if (Array.isArray(value)) return value.length ? String(value[0]).trim() : '';
          if (value == null || value === '') return '';
          return String(value).trim();
        }
      }
    } catch {
      return text;
    }
    return text;
  }
}
