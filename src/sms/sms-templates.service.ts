import { BadRequestException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SmsCatalogService, SmsFilter } from './sms-catalog.service';
import { SmsService } from './sms.service';
import { SaveSmsTemplateDto } from './dto/sms.dto';
import { classDateKey, firstStartByClassDate } from '../common/utils/first-course';

const ABSENCE_CODE = 'absence';
const MESSAGE_LIMIT = 200;
const ABSENCE_SCAN = 1000;
const OPEN_DELIVERY = new Set(['0', '5', '8', '100', '200', '400']);
const LOG_LIMIT = 200;
const REFRESH_LIMIT = 40;
const ABSENCE_BODY = 'والدین محترم دانش‌آموز {{student.firstName}} {{student.lastName}} فرزند شما در تاریخ {{date}} در مدرسه حضور نداشته است';

@Injectable()
export class SmsTemplatesService implements OnModuleInit {
  constructor(
    private prisma: PrismaService,
    private catalog: SmsCatalogService,
    private sms: SmsService,
  ) {}

  async onModuleInit() {
    const existing = await this.prisma.smsTemplate.findUnique({ where: { code: ABSENCE_CODE } });
    if (existing) return;
    await this.prisma.smsTemplate.create({
      data: {
        code: ABSENCE_CODE,
        name: 'پیامک غیبت',
        rootModel: 'AttendanceRecord',
        phonePath: 'student.fatherPhoneNumber',
        body: ABSENCE_BODY,
        system: true,
      },
    });
  }

  list() {
    return this.prisma.smsTemplate.findMany({ orderBy: [{ system: 'desc' }, { name: 'asc' }] });
  }

  async getByCode(code: string) {
    const template = await this.prisma.smsTemplate.findUnique({ where: { code } });
    if (!template) throw new NotFoundException('قالب پیامک یافت نشد');
    return template;
  }

  async create(dto: SaveSmsTemplateDto) {
    this.catalog.assertTemplate(dto.rootModel, dto.phonePath, dto.body);
    return this.prisma.smsTemplate.create({ data: { ...dto, system: false } });
  }

  async update(id: string, dto: SaveSmsTemplateDto) {
    const current = await this.find(id);
    if (current.system && dto.rootModel !== current.rootModel) {
      throw new BadRequestException('موجودیت قالب پیش‌فرض قابل تغییر نیست');
    }
    this.catalog.assertTemplate(dto.rootModel, dto.phonePath, dto.body);
    return this.prisma.smsTemplate.update({ where: { id }, data: dto });
  }

  async remove(id: string) {
    const current = await this.find(id);
    if (current.system) throw new BadRequestException('قالب پیش‌فرض قابل حذف نیست');
    await this.prisma.smsTemplate.delete({ where: { id } });
    return { success: true };
  }

  async preview(id: string, filters: SmsFilter[] = [], recordIds?: string[]) {
    const template = await this.find(id);
    const result = await this.collectTemplate(template, filters, recordIds);
    return {
      templateId: template.id,
      capped: result.capped,
      items: result.items.map((item) => ({
        recordId: item.recordId,
        recordIds: item.recordIds ?? (item.recordId ? [item.recordId] : []),
        phone: this.mask(item.phone),
        text: item.text,
        problems: item.problems,
        skipReason: item.skipReason ?? null,
      })),
    };
  }

  async sendTemplate(id: string, filters: SmsFilter[] = [], recordIds?: string[]) {
    const template = await this.find(id);
    const result = await this.collectTemplate(template, filters, recordIds);
    return this.deliver(template.id, result.items.map((item) => ({ ...item, recordModel: template.rootModel })));
  }

  async sendOne(phone: string, text: string) {
    return this.deliver(null, [{ recordId: '', recordModel: null, phone, text }]);
  }

  async listMessages() {
    const rows = await this.prisma.smsMessage.findMany({
      orderBy: { createdAt: 'desc' },
      take: LOG_LIMIT,
      include: { batch: { select: { template: { select: { name: true } } } } },
    });
    return rows.map((row) => ({
      id: row.id,
      phone: row.phone,
      text: row.text,
      status: row.status,
      recId: row.recId,
      error: row.error,
      deliveryCode: row.deliveryCode,
      deliveryLabel: this.sms.deliveryLabel(row.deliveryCode),
      templateName: row.batch.template?.name ?? null,
      createdAt: row.createdAt,
    }));
  }

  async refreshDeliveries() {
    const rows = await this.prisma.smsMessage.findMany({
      where: { status: 'SENT', recId: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: LOG_LIMIT,
    });
    const waiting = rows.filter((row) => /^\d{11,}$/.test(row.recId ?? '') && (row.deliveryCode == null || OPEN_DELIVERY.has(row.deliveryCode)));
    const pending = waiting.slice(0, REFRESH_LIMIT);
    if (!pending.length) {
      const practice = rows.some((row) => row.status === 'SENT' && row.recId && !/^\d{11,}$/.test(row.recId));
      const notice = !this.sms.live()
        ? 'ارسال واقعی فعال نیست و وضعیت تحویل از ملی‌پیامک خوانده نمی‌شود'
        : practice
          ? 'این پیام‌ها هنگام آزمایش ارسال شده‌اند و شناسه ملی‌پیامک ندارند. ارسال بعدی قابل پیگیری است.'
          : null;
      return { checked: 0, updated: 0, remaining: 0, notice };
    }
    let checked = 0;
    let updated = 0;
    for (const row of pending) {
      let result: { code: string | null; accountError?: string };
      try {
        result = await this.sms.delivery(row.recId ?? '');
      } catch {
        return { checked, updated, remaining: pending.length - checked, notice: 'ارتباط با سامانه پیامک برقرار نشد' };
      }
      if (result.accountError) {
        const notice = result.accountError === 'console'
          ? 'ارسال واقعی فعال نیست و وضعیت تحویل از ملی‌پیامک خوانده نمی‌شود'
          : result.accountError;
        return { checked, updated, remaining: pending.length - checked, notice };
      }
      checked += 1;
      if (result.code !== row.deliveryCode) updated += 1;
      await this.prisma.smsMessage.update({
        where: { id: row.id },
        data: { deliveryCode: result.code, deliveryCheckedAt: new Date() },
      });
    }
    const remaining = waiting.length - checked;
    return { checked, updated, remaining: Math.max(0, remaining), notice: null };
  }

  private async deliver(
    templateId: string | null,
    items: Array<{ recordId: string; recordIds?: string[]; recordModel: string | null; phone: string; text: string; skipReason?: string }>,
  ) {
    let sent = 0;
    let failed = 0;
    let skipped = 0;
    const pending = items.filter((item) => {
      if (item.skipReason || !item.phone) {
        skipped += 1;
        return false;
      }
      return true;
    });
    if (!pending.length) return { batchId: null, sent, failed, skipped };
    const batch = await this.prisma.smsBatch.create({ data: { templateId } });
    for (const item of pending) {
      const result = await this.sms.send(item.phone, item.text);
      if (result.sent) sent += 1;
      else failed += 1;
      await this.prisma.smsMessage.create({
        data: {
          batchId: batch.id,
          recordModel: item.recordModel,
          recordId: item.recordId || null,
          phone: this.mask(item.phone),
          text: item.text,
          status: result.sent ? 'SENT' : 'FAILED',
          recId: result.recId ?? null,
          error: result.reason ?? null,
        },
      });
      const recordIds = (item.recordIds?.length ? item.recordIds : [item.recordId]).filter(Boolean);
      if (result.sent && item.recordModel === 'AttendanceRecord' && recordIds.length) {
        await this.prisma.attendanceRecord.updateMany({
          where: { id: { in: recordIds }, status: 'ABSENT' },
          data: { smsNotifiedAt: new Date(), informedAt: new Date(), informedChannel: 'SMS' },
        });
      }
    }
    return { batchId: batch.id, sent, failed, skipped };
  }

  private async collectTemplate(
    template: { code: string | null; rootModel: string; phonePath: string; body: string },
    filters: SmsFilter[],
    recordIds?: string[],
  ) {
    const absence = template.code === ABSENCE_CODE;
    const selected = (recordIds ?? []).map((id) => id.trim()).filter(Boolean).length;
    const take = absence ? Math.min(selected || ABSENCE_SCAN, selected ? 2000 : ABSENCE_SCAN) : MESSAGE_LIMIT;
    const result = await this.catalog.collect(template.rootModel, template.phonePath, template.body, filters, recordIds, take);
    if (!absence) return result;
    const grouped = await this.groupAbsence(result.items);
    return {
      capped: result.capped || grouped.length > MESSAGE_LIMIT,
      items: grouped.slice(0, MESSAGE_LIMIT),
    };
  }

  private async groupAbsence(items: Array<{ recordId: string; phone: string; text: string; problems: Array<{ path: string | null; message: string }>; skipReason?: string; recordIds?: string[] }>) {
    const ids = items.map((item) => item.recordId).filter(Boolean);
    const rows = ids.length
      ? await this.prisma.attendanceRecord.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          studentId: true,
          date: true,
          status: true,
          classCycle: { select: { classId: true } },
          lesson: { select: { timeSlot: { select: { startTime: true } } } },
        },
      })
      : [];
    const first = await firstStartByClassDate(
      this.prisma,
      rows.map((row) => row.classCycle.classId),
      rows.map((row) => row.date),
    );
    const firstIds = new Set(rows.filter((row) => {
      const start = first.get(classDateKey(row.classCycle.classId, row.date));
      return row.status === 'ABSENT' && start === row.lesson.timeSlot.startTime;
    }).map((row) => row.id));
    const byId = new Map(rows.map((row) => [row.id, row]));
    const groups = new Map<string, typeof items[number] & { recordIds: string[] }>();
    const order: string[] = [];
    for (const item of items) {
      const row = byId.get(item.recordId);
      const key = row ? `${row.studentId}|${row.date.toISOString()}` : item.recordId || item.text;
      const existing = groups.get(key);
      if (!existing) {
        groups.set(key, { ...item, recordIds: item.recordId ? [item.recordId] : [] });
        order.push(key);
        continue;
      }
      if (item.recordId) existing.recordIds.push(item.recordId);
      if (existing.skipReason && !item.skipReason) {
        existing.recordId = item.recordId;
        existing.phone = item.phone;
        existing.text = item.text;
        existing.problems = item.problems;
        existing.skipReason = undefined;
      }
    }
    return order
      .filter((key) => groups.get(key)!.recordIds.some((id) => firstIds.has(id)))
      .map((key) => groups.get(key)!);
  }

  private mask(phone: string) {
    if (!phone) return '';
    return phone.replace(/\d(?=\d{4})/g, '*');
  }

  private async find(id: string) {
    const template = await this.prisma.smsTemplate.findUnique({ where: { id } });
    if (!template) throw new NotFoundException('قالب پیامک یافت نشد');
    return template;
  }
}
