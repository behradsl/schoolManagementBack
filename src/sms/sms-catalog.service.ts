import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { formatJalali, parseJalali } from '../common/utils/jalali';

type DmmfField = {
  name: string;
  kind: string;
  type: string;
  isList: boolean;
  isRequired: boolean;
  isId?: boolean;
};

type DmmfModel = { name: string; fields: DmmfField[] };

export type CatalogField = {
  name: string;
  kind: 'scalar' | 'enum' | 'relation';
  type: string;
  isList: boolean;
  isRequired: boolean;
  isId: boolean;
};

export type SmsFilter = { path: string; op: 'eq' | 'contains' | 'gte' | 'lte'; value: string };

export type SmsPreviewProblem = { path: string | null; message: string };

export type SmsPreviewItem = {
  recordId: string;
  recordIds?: string[];
  phone: string;
  text: string;
  problems: SmsPreviewProblem[];
  skipReason?: string;
};

const FIELD_LABEL: Record<string, string> = {
  firstName: 'نام',
  lastName: 'نام خانوادگی',
  date: 'تاریخ',
  status: 'وضعیت',
  fatherPhoneNumber: 'شماره پدر',
  motherPhoneNumber: 'شماره مادر',
  guardianPhone: 'شماره سرپرست',
  phoneNumber: 'شماره تماس',
  courseName: 'درس',
  name: 'نام',
  nationalCode: 'کد ملی',
  address: 'نشانی',
  studentNumber: 'شماره دانش‌آموزی',
  note: 'توضیح',
  fatherFirstName: 'نام پدر',
  fatherLastName: 'نام خانوادگی پدر',
  motherFirstName: 'نام مادر',
  motherLastName: 'نام خانوادگی مادر',
  guardianName: 'نام سرپرست',
  guardianLastName: 'نام خانوادگی سرپرست',
  guardianAddress: 'نشانی سرپرست',
  guardianRelation: 'نسبت سرپرست',
  birthDate: 'تاریخ تولد',
  smsNotifiedAt: 'زمان پیامک قبلی',
  startDate: 'تاریخ شروع',
  endDate: 'تاریخ پایان',
  fieldOfStudy: 'رشته',
  level: 'پایه',
  teachingField: 'رشته تدریس',
  personnelNumber: 'شماره پرسنلی',
  description: 'توضیح',
  student: 'دانش‌آموز',
  class: 'کلاس',
  lesson: 'درس',
  teacher: 'دبیر',
  studyYear: 'سال تحصیلی',
  school: 'مدرسه',
  classCycle: 'سیکل کلاس',
  timeSlot: 'زنگ',
  justification: 'دلیل غیبت',
  cycle: 'سیکل',
};

const VALUE_LABEL: Record<string, string> = {
  PRESENT: 'حاضر',
  ABSENT: 'غایب',
  DELAY: 'تأخیر',
  RUSH: 'تعجیل',
  SICKNESS: 'استعلاجی',
  PARENT_REQUEST: 'هماهنگی والدین',
  MANAGER_REQUEST: 'درخواست مدیریت',
  OTHER: 'سایر',
  true: 'بله',
  false: 'خیر',
  ADMIN: 'مدیر',
  TEACHER: 'دبیر',
  DAILY: 'روزانه',
  MONTHLY: 'ماهانه',
  OCCASIONAL: 'موردی',
  INPUT: 'ورودی',
  CALCULATED: 'محاسباتی',
  HOLIDAY: 'تعطیل',
  CLOSURE: 'تعطیلی',
};

const HIDDEN_FIELDS = new Set(['password']);
const OWN_MODELS = new Set(['SmsTemplate', 'SmsBatch', 'SmsMessage']);
const MAX_DEPTH = 5;
const MAX_ROWS = 200;

@Injectable()
export class SmsCatalogService {
  constructor(private prisma: PrismaService) {}

  catalog() {
    const models = this.models();
    const enums = Object.fromEntries(
      Prisma.dmmf.datamodel.enums.map((item) => [item.name, item.values.map((value) => value.name)]),
    );
    return {
      models: models.map((model) => ({
        name: model.name,
        fields: model.fields
          .filter((field) => !HIDDEN_FIELDS.has(field.name) && field.kind !== 'unsupported')
          .map((field) => ({
            name: field.name,
            kind: field.kind === 'object' ? 'relation' : field.kind === 'enum' ? 'enum' : 'scalar',
            type: field.type,
            isList: field.isList,
            isRequired: field.isRequired,
            isId: Boolean(field.isId),
          })),
      })),
      enums,
    };
  }

  collect(rootModel: string, phonePath: string, body: string, filters: SmsFilter[] = [], recordIds?: string[], take = MAX_ROWS) {
    this.assertModel(rootModel);
    const tokenPaths = this.tokens(body);
    this.assertScalarPath(rootModel, phonePath);
    for (const token of tokenPaths) this.assertScalarPath(rootModel, token);
    for (const filter of filters) this.assertFilter(rootModel, filter);
    const ids = [...new Set((recordIds ?? []).map((id) => id.trim()).filter(Boolean))];
    const idName = this.idName(rootModel);
    if (ids.length && !idName) throw new BadRequestException('این موجودیت فهرست شناسه ندارد');
    const include = this.includeFor(rootModel, [
      phonePath,
      ...tokenPaths,
      ...filters.filter((filter) => !this.attendanceFlag(rootModel, filter)).map((filter) => filter.path),
    ]);
    const where = this.whereFor(rootModel, filters, ids, idName);
    const delegateName = rootModel.charAt(0).toLowerCase() + rootModel.slice(1);
    const delegate = (this.prisma as unknown as Record<string, { findMany: (args: unknown) => Promise<Array<Record<string, unknown>>> }>)[delegateName];
    if (!delegate?.findMany) throw new BadRequestException('موجودیت پیامک یافت نشد');
    const limit = Math.min(Math.max(take, 1), 2000);
    const orderBy = this.orderFor(rootModel);
    return delegate.findMany({
      where,
      include,
      take: limit + 1,
      ...(orderBy ? { orderBy } : {}),
    }).then((rows) => {
      const capped = rows.length > limit;
      const items = rows.slice(0, limit).map((row) => this.previewRow(row, rootModel, idName, phonePath, body));
      return { capped, items };
    });
  }

  tokens(body: string) {
    return [...body.matchAll(/\{\{\s*([A-Za-z_][A-Za-z0-9_.]*)\s*\}\}/g)].map((match) => match[1]);
  }

  assertTemplate(rootModel: string, phonePath: string, body: string) {
    if (!body.trim()) throw new BadRequestException('متن پیامک را وارد کنید');
    this.assertModel(rootModel);
    const phone = this.walk(rootModel, phonePath);
    const leaf = phone[phone.length - 1];
    if (!leaf || leaf.kind !== 'scalar' || leaf.type !== 'String') {
      throw new BadRequestException('مسیر شماره تماس باید یک فیلد متنی باشد');
    }
    for (const token of this.tokens(body)) this.assertScalarPath(rootModel, token);
  }

  private orderFor(modelName: string) {
    const fields = this.assertModel(modelName).fields;
    const has = (name: string) => fields.some((field) => field.name === name && !field.isList);
    if (has('date')) return [{ date: 'desc' }, ...(has('createdAt') ? [{ createdAt: 'desc' }] : [])];
    if (has('createdAt')) return [{ createdAt: 'desc' }];
    const idName = this.idName(modelName);
    return idName ? [{ [idName]: 'desc' }] : undefined;
  }

  private previewRow(row: Record<string, unknown>, root: string, idName: string | null, phonePath: string, body: string): SmsPreviewItem {
    const recordId = idName ? String(row[idName] ?? '') : '';
    const phone = this.phone(this.read(row, phonePath));
    const missing: string[] = [];
    const text = body.replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_.]*)\s*\}\}/g, (_all, path: string) => {
      const shown = this.present(root, path, this.read(row, path));
      if (!shown) missing.push(path);
      return shown;
    });
    const problems: SmsPreviewProblem[] = [];
    if (!phone.value) problems.push({ path: phonePath, message: 'شماره تماس موجود نیست' });
    else if (!phone.valid) problems.push({ path: phonePath, message: 'شماره موبایل معتبر نیست' });
    for (const path of missing) problems.push({ path, message: `مقدار «${this.fieldLabel(path)}» خالی است` });
    if (!text.trim() && !missing.length) problems.push({ path: null, message: 'متن پیامک خالی است' });
    return {
      recordId,
      phone: phone.value,
      text,
      problems,
      skipReason: problems.length ? problems.map((problem) => problem.message).join('؛ ') : undefined,
    };
  }

  private fieldLabel(path: string) {
    return path.split('.').map((part) => FIELD_LABEL[part] ?? part).join(' › ');
  }

  private present(root: string, path: string, value: unknown) {
    const shown = this.display(value).trim();
    if (!shown) return '';
    const leaf = this.walk(root, path).at(-1);
    if (leaf?.kind === 'enum' || leaf?.type === 'Boolean') return VALUE_LABEL[shown] ?? shown;
    return shown;
  }

  private phone(value: unknown) {
    const raw = this.display(value).replace(/[^\d+]/g, '');
    if (!raw) return { value: '', valid: false };
    let phone = raw;
    if (raw.startsWith('+98')) phone = `0${raw.slice(3)}`;
    else if (raw.startsWith('98') && raw.length === 12) phone = `0${raw.slice(2)}`;
    else if (/^9\d{9}$/.test(raw)) phone = `0${raw}`;
    return { value: phone, valid: /^09\d{9}$/.test(phone) };
  }

  private display(value: unknown): string {
    if (value == null) return '';
    if (value instanceof Date) return formatJalali(value) ?? '';
    if (typeof value === 'bigint') return value.toString();
    if (typeof value === 'object') return String(value);
    return String(value);
  }

  private read(row: unknown, path: string): unknown {
    return path.split('.').reduce<unknown>((current, key) => {
      if (current == null || typeof current !== 'object') return undefined;
      return (current as Record<string, unknown>)[key];
    }, row);
  }

  private whereFor(root: string, filters: SmsFilter[], ids: string[], idName: string | null) {
    const where: Record<string, unknown> = {};
    for (const filter of filters) {
      if (this.attendanceFlag(root, filter)) {
        const yes = filter.value.trim() === 'true';
        if (filter.path === 'justified') where.justification = yes ? { isNot: null } : { is: null };
        else where.informedAt = yes ? { not: null } : null;
        continue;
      }
      const resolved = this.walk(root, filter.path);
      const leaf = resolved[resolved.length - 1];
      this.assign(where, filter.path.split('.'), this.condition(leaf, filter));
    }
    if (!ids.length || !idName) return where;
    const idFilter = { [idName]: { in: ids } };
    return Object.keys(where).length ? { AND: [where, idFilter] } : idFilter;
  }

  private condition(leaf: { type: string; kind: string }, filter: SmsFilter): unknown {
    const value = filter.value.trim();
    if (!value) throw new BadRequestException('مقدار فیلتر را وارد کنید');
    if (leaf.kind === 'enum' || leaf.type === 'String' || leaf.type === 'Boolean') {
      if (filter.op === 'contains' && leaf.type === 'String') return { contains: value, mode: 'insensitive' };
      if (filter.op !== 'eq') throw new BadRequestException('این فیلتر فقط برابر است');
      if (leaf.type === 'Boolean') return value === 'true';
      return value;
    }
    if (leaf.type === 'DateTime') {
      const date = this.date(value);
      if (filter.op === 'eq') return date;
      if (filter.op === 'gte' || filter.op === 'lte') return { [filter.op]: date };
      throw new BadRequestException('فیلتر تاریخ نامعتبر است');
    }
    if (leaf.type === 'Int' || leaf.type === 'Float' || leaf.type === 'Decimal' || leaf.type === 'BigInt') {
      const number = Number(value);
      if (Number.isNaN(number)) throw new BadRequestException('مقدار عددی نامعتبر است');
      if (filter.op === 'eq') return number;
      if (filter.op === 'gte' || filter.op === 'lte') return { [filter.op]: number };
      throw new BadRequestException('فیلتر عددی نامعتبر است');
    }
    throw new BadRequestException('این فیلد قابل فیلتر نیست');
  }

  private date(value: string) {
    try {
      return parseJalali(value);
    } catch {
      throw new BadRequestException('تاریخ شمسی نامعتبر است');
    }
  }

  private assign(where: Record<string, unknown>, segments: string[], leaf: unknown) {
    let cursor = where;
    for (let index = 0; index < segments.length - 1; index += 1) {
      const key = segments[index];
      const next = (cursor[key] as Record<string, unknown> | undefined) ?? {};
      cursor[key] = next;
      cursor = next;
    }
    const last = segments[segments.length - 1];
    const current = cursor[last];
    if (current && typeof current === 'object' && leaf && typeof leaf === 'object' && !Array.isArray(leaf)) {
      cursor[last] = { ...(current as Record<string, unknown>), ...(leaf as Record<string, unknown>) };
      return;
    }
    cursor[last] = leaf;
  }

  private includeFor(root: string, paths: string[]) {
    const include: Record<string, unknown> = {};
    for (const path of paths) {
      const resolved = this.walk(root, path);
      let cursor = include;
      for (const step of resolved) {
        if (step.kind !== 'relation') break;
        const next = (cursor[step.name] as { include: Record<string, unknown> } | undefined) ?? { include: {} };
        cursor[step.name] = next;
        cursor = next.include;
      }
    }
    return this.prune(include);
  }

  private prune(include: Record<string, unknown>): Record<string, unknown> | undefined {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(include)) {
      const nested = value as { include: Record<string, unknown> };
      const child = this.prune(nested.include);
      result[key] = child ? { include: child } : true;
    }
    return Object.keys(result).length ? result : undefined;
  }

  private attendanceFlag(root: string, filter: SmsFilter) {
    return root === 'AttendanceRecord' && (filter.path === 'justified' || filter.path === 'informed');
  }

  private assertFilter(root: string, filter: SmsFilter) {
    if (this.attendanceFlag(root, filter)) {
      if (filter.op !== 'eq' || !['true', 'false'].includes(filter.value.trim())) {
        throw new BadRequestException('فیلتر نامعتبر است');
      }
      return;
    }
    const resolved = this.walk(root, filter.path);
    const leaf = resolved[resolved.length - 1];
    if (leaf.kind === 'relation') throw new BadRequestException('فیلتر باید روی یک فیلد باشد');
    if (!['eq', 'contains', 'gte', 'lte'].includes(filter.op)) throw new BadRequestException('عملگر فیلتر نامعتبر است');
  }

  private assertScalarPath(root: string, path: string) {
    const resolved = this.walk(root, path);
    const leaf = resolved[resolved.length - 1];
    if (!leaf || leaf.kind === 'relation') throw new BadRequestException('مسیر فیلد نامعتبر است');
  }

  private walk(root: string, path: string) {
    const names = path.split('.').filter(Boolean);
    if (!names.length || names.length > MAX_DEPTH) throw new BadRequestException('مسیر فیلد نامعتبر است');
    let model = this.assertModel(root);
    const seen = new Set<string>([root]);
    const steps: Array<{ name: string; kind: string; type: string }> = [];
    for (const name of names) {
      const field = model.fields.find((item) => item.name === name && !HIDDEN_FIELDS.has(item.name));
      if (!field || field.isList) throw new BadRequestException('مسیر فیلد نامعتبر است');
      steps.push({ name, kind: field.kind === 'object' ? 'relation' : field.kind, type: field.type });
      if (field.kind === 'object') {
        if (seen.has(field.type)) throw new BadRequestException('مسیر فیلد نامعتبر است');
        seen.add(field.type);
        model = this.assertModel(field.type);
      }
    }
    if (steps[steps.length - 1]?.kind === 'relation') return steps;
    return steps;
  }

  private idName(modelName: string) {
    const ids = this.assertModel(modelName).fields.filter((field) => field.isId && !field.isList);
    if (ids.length !== 1) return null;
    return ids[0].name;
  }

  private assertModel(name: string) {
    const model = this.models().find((item) => item.name === name);
    if (!model) throw new BadRequestException('موجودیت پیامک یافت نشد');
    return model;
  }

  private models(): DmmfModel[] {
    return (Prisma.dmmf.datamodel.models as unknown as DmmfModel[]).filter((model) => !OWN_MODELS.has(model.name));
  }
}
