import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { FactorKind, FactorOperation, FactorPeriod, Prisma, Role } from '@prisma/client';
import { jalaliMonthBounds, parseJalali } from '../common/utils/jalali';
import { PrismaService } from '../prisma/prisma.service';
import { SaveOverallGradesDto, UpsertManagerFactorDto, UpsertManagerOverrideDto } from './dto/manager-factor.dto';

const DEFAULT_FACTOR_NAME = 'نمره ی ماهانه';
const OPS_TWO = new Set<FactorOperation>([FactorOperation.SUBTRACT, FactorOperation.MULTIPLY, FactorOperation.DIVIDE]);
const OPS_BATCH = new Set<FactorOperation>([FactorOperation.SUM, FactorOperation.AVERAGE]);

type Scope = { classId: string | null; courseName: string | null; overall?: boolean };
type SourceRow = { sourceId: string; position: number; source: { id: string; name: string; period: FactorPeriod; classId: string | null; courseName: string | null } };
type FactorRow = Prisma.ManagerFactorGetPayload<{
  include: {
    class: true;
    sources: { include: { source: true }; orderBy: { position: 'asc' } };
    dates: { orderBy: { date: 'asc' } };
    overrides: { include: { class: true; sources: { include: { source: true }; orderBy: { position: 'asc' } } } };
  };
}>;

@Injectable()
export class ManagerFactorsService {
  constructor(private prisma: PrismaService) {}

  async list() {
    await this.ensureDefinition();
    const [factors, classes, lessons] = await Promise.all([
      this.prisma.managerFactor.findMany({
        include: {
          class: true,
          sources: { include: { source: true }, orderBy: { position: 'asc' } },
          dates: { orderBy: { date: 'asc' } },
          overrides: { include: { class: true, sources: { include: { source: true }, orderBy: { position: 'asc' } } } },
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.schoolClass.findMany({ select: { id: true, name: true } }),
      this.prisma.lesson.findMany({ distinct: ['courseName'], select: { courseName: true } }),
    ]);
    return {
      factors: factors.map((factor) => this.serialize(factor)),
      classes: [...classes].sort((a, b) => a.name.localeCompare(b.name, 'fa')),
      courses: [...new Set(lessons.map((lesson) => lesson.courseName))].sort((a, b) => a.localeCompare(b, 'fa')),
    };
  }

  async create(dto: UpsertManagerFactorDto) {
    const scope = await this.assertScope(dto.classId, dto.courseName, dto.overall);
    const name = dto.name.trim();
    if (name === DEFAULT_FACTOR_NAME) {
      throw new BadRequestException('نمره ماهانه عامل عمومی مدیر است و از قبل وجود دارد');
    }
    this.assertBounds(dto);
    this.assertEventDates(dto, scope);
    await this.assertFormula(dto, scope, null);
    await this.preflight((factors) => [...factors, this.draftFactor(dto, scope, '__new__')]);
    try {
      await this.prisma.managerFactor.create({
        data: this.definitionData(dto, scope, false),
      });
    } catch (error) {
      this.rethrowUnique(error);
    }
    if (!scope.overall) await this.syncAll();
    return this.list();
  }

  async update(id: string, dto: UpsertManagerFactorDto) {
    const current = await this.factorOrThrow(id);
    const scope = current.isDefault
      ? { classId: null, courseName: null, overall: false }
      : await this.assertScope(dto.classId, dto.courseName, dto.overall);
    const name = current.isDefault ? current.name : dto.name.trim();
    if (current.isDefault && (dto.period !== FactorPeriod.MONTHLY || dto.classId || dto.courseName || dto.overall)) {
      throw new BadRequestException('نمره ماهانه عمومی است و فقط ماهانه می‌ماند');
    }
    if (dto.period !== current.period) {
      const grades = await this.prisma.gradeEntry.count({ where: { factor: { managerFactorId: id } } });
      if (grades > 0) throw new BadRequestException('برای این عامل نمره ثبت شده و دوره‌اش قابل تغییر نیست');
    }
    if (current.overall !== Boolean(scope.overall)) {
      const stored = await this.prisma.managerFactorGrade.count({ where: { factorId: id } });
      if (stored > 0) throw new BadRequestException('برای این نمره کلی مقدار ثبت شده و محدوده قابل تغییر نیست');
    }
    const nextDto = { ...dto, name, period: current.isDefault ? FactorPeriod.MONTHLY : dto.period };
    this.assertBounds(nextDto);
    this.assertEventDates(nextDto, scope);
    await this.assertFormula(nextDto, scope, id);
    await this.preflight((factors) => factors.map((factor) => factor.id === id ? { ...factor, ...this.draftFactor(nextDto, scope, id), overrides: factor.overrides } : factor));
    await this.removeInstancesOutside(id, scope);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.managerEventDate.deleteMany({ where: { factorId: id } });
        await tx.managerFactorSource.deleteMany({ where: { factorId: id } });
        await tx.managerFactor.update({
          where: { id },
          data: {
            ...this.definitionData({ ...dto, name, period: current.isDefault ? 'MONTHLY' : dto.period }, scope, current.isDefault),
            isDefault: current.isDefault,
          },
        });
      });
    } catch (error) {
      this.rethrowUnique(error);
    }
    if (!scope.overall) await this.syncAll();
    return this.list();
  }

  async remove(id: string) {
    const current = await this.factorOrThrow(id);
    if (current.isDefault) throw new BadRequestException('نمره ماهانه قابل حذف نیست');
    const [used, overrideUsed, grades] = await Promise.all([
      this.prisma.managerFactorSource.count({ where: { sourceId: id } }),
      this.prisma.managerOverrideSource.count({ where: { sourceId: id } }),
      this.prisma.gradeEntry.count({ where: { factor: { managerFactorId: id } } }),
    ]);
    if (used || overrideUsed) throw new BadRequestException('این عامل در فرمول عامل دیگری استفاده شده و قابل حذف نیست');
    if (grades > 0) throw new BadRequestException('برای این عامل نمره ثبت شده و قابل حذف نیست');
    const instances = await this.prisma.gradeFactor.findMany({ where: { managerFactorId: id }, select: { id: true } });
    const instanceIds = instances.map((row) => row.id);
    if (instanceIds.length) {
      const external = await this.prisma.gradeFactorSource.count({
        where: { sourceId: { in: instanceIds }, factorId: { notIn: instanceIds } },
      });
      if (external > 0) throw new BadRequestException('این عامل در فرمول عامل دبیر استفاده شده و قابل حذف نیست');
      await this.prisma.gradeFactorSource.deleteMany({
        where: { OR: [{ factorId: { in: instanceIds } }, { sourceId: { in: instanceIds } }] },
      });
      await this.prisma.gradeFactor.deleteMany({ where: { id: { in: instanceIds } } });
    }
    await this.prisma.managerFactor.delete({ where: { id } });
    return { success: true };
  }

  async saveOverride(id: string, dto: UpsertManagerOverrideDto) {
    const factor = await this.factorOrThrow(id);
    if (factor.overall) throw new BadRequestException('نمره کلی استثنا ندارد');
    const scope = await this.assertScope(dto.classId, dto.courseName);
    this.assertNarrower(factor, scope);
    await this.assertFormula({ ...dto, period: factor.period }, scope, id);
    await this.preflight((factors) => factors.map((item) => {
      if (item.id !== id) return item;
      const override = {
        id: '__override__',
        managerFactorId: id,
        classId: scope.classId,
        courseName: scope.courseName,
        kind: dto.kind as FactorKind,
        operation: (dto.kind === 'CALCULATED' ? dto.operation ?? null : null) as FactorOperation | null,
        scaleToMax: dto.scaleToMax == null ? null : new Prisma.Decimal(dto.scaleToMax),
        createdAt: new Date(),
        updatedAt: new Date(),
        class: null,
        sources: (dto.sources ?? []).map((source, position) => ({
          overrideId: '__override__',
          sourceId: source.sourceId,
          position,
          source: item,
        })),
      };
      return {
        ...item,
        overrides: [...item.overrides.filter((row) => !this.sameScope(row, scope)), override as FactorRow['overrides'][number]],
      };
    }));
    const existing = factor.overrides.find((override) => this.sameScope(override, scope));
    if (existing) {
      await this.prisma.$transaction(async (tx) => {
        await tx.managerOverrideSource.deleteMany({ where: { overrideId: existing.id } });
        await tx.managerFactorOverride.update({
          where: { id: existing.id },
          data: {
            kind: dto.kind,
            operation: dto.kind === FactorKind.CALCULATED ? dto.operation : null,
            scaleToMax: dto.kind === FactorKind.CALCULATED && dto.operation === FactorOperation.SCALE ? dto.scaleToMax : null,
            sources: { create: this.sourceLinks(dto) },
          },
        });
      });
    } else {
      await this.prisma.managerFactorOverride.create({
        data: {
          managerFactorId: id,
          classId: scope.classId,
          courseName: scope.courseName,
          kind: dto.kind,
          operation: dto.kind === FactorKind.CALCULATED ? dto.operation : null,
          scaleToMax: dto.kind === FactorKind.CALCULATED && dto.operation === FactorOperation.SCALE ? dto.scaleToMax : null,
          sources: { create: this.sourceLinks(dto) },
        },
      });
    }
    await this.syncAll();
    return this.list();
  }

  async removeOverride(id: string) {
    const current = await this.prisma.managerFactorOverride.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('استثنای عامل یافت نشد');
    await this.prisma.managerFactorOverride.delete({ where: { id } });
    await this.syncAll();
    return this.list();
  }

  async syncCourse(classId: string, courseName: string) {
    await this.ensureDefinition();
    const factors = (await this.allFactors()).filter((factor) => this.matches(factor, classId, courseName));
    const order = this.ordered(factors, classId, courseName);
    const schoolClass = await this.prisma.schoolClass.findUnique({ where: { id: classId }, select: { name: true } });
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`manager:${classId}:${courseName}`}))`;
      const existing = await tx.gradeFactor.findMany({ where: { classId, courseName } });
      const instanceOf = new Map<string, string>();
      for (const factor of order) {
        const linked = existing.find((row) => row.managerFactorId === factor.id);
        const byName = existing.find((row) => row.name === factor.name);
        if (byName && !byName.managerFactorId && byName.definedBy === Role.TEACHER) {
          throw new BadRequestException(`در کلاس ${schoolClass?.name ?? ''} درس ${courseName} دبیر عاملی به نام «${factor.name}» دارد`);
        }
        const current = linked ?? (byName && (!byName.managerFactorId || byName.managerFactorId === factor.id) ? byName : null);
        const effective = this.effective(factor, classId, courseName);
        const keepTeacher = Boolean(current?.teacherCalculated) && effective.kind === FactorKind.INPUT;
        const managedDates = factor.period === FactorPeriod.OCCASIONAL && factor.classId && factor.courseName
          ? factor.dates.map((item) => item.date)
          : null;
        const base = {
          name: factor.name,
          description: factor.description,
          period: factor.period,
          minGrade: factor.minGrade,
          maxGrade: factor.maxGrade,
          definedBy: Role.ADMIN,
          isDefault: factor.isDefault,
          managerFactorId: factor.id,
        };
        const formula = {
          kind: effective.kind,
          operation: effective.kind === FactorKind.CALCULATED ? effective.operation : null,
          scaleToMax: effective.kind === FactorKind.CALCULATED && effective.operation === FactorOperation.SCALE ? effective.scaleToMax : null,
          teacherCalculated: false,
        };
        let instanceId = current?.id;
        if (!instanceId) {
          const created = await tx.gradeFactor.create({
            data: { ...base, ...formula, classId, courseName },
          });
          instanceId = created.id;
          existing.push(created);
        } else {
          await tx.gradeFactor.update({
            where: { id: instanceId },
            data: keepTeacher ? base : { ...base, ...formula },
          });
        }
        if (managedDates) await this.replaceGradeDates(tx, instanceId, managedDates);
        instanceOf.set(factor.id, instanceId);
        if (!keepTeacher) {
          const sourceIds = effective.sources.map((sourceId) => {
            const mapped = instanceOf.get(sourceId);
            if (!mapped) throw new BadRequestException(`عامل وابسته «${factor.name}» در درس ${courseName} آماده نیست`);
            return mapped;
          });
          await tx.gradeFactorSource.deleteMany({ where: { factorId: instanceId } });
          if (sourceIds.length) {
            await tx.gradeFactorSource.createMany({
              data: sourceIds.map((sourceId, position) => ({ factorId: instanceId!, sourceId, position })),
            });
          }
        }
      }
    });
  }

  private async syncAll() {
    const lessons = await this.prisma.lesson.findMany({
      select: { courseName: true, classCycle: { select: { classId: true } } },
    });
    const seen = new Set<string>();
    for (const lesson of lessons) {
      const key = `${lesson.classCycle.classId}:${lesson.courseName}`;
      if (seen.has(key)) continue;
      seen.add(key);
      await this.syncCourse(lesson.classCycle.classId, lesson.courseName);
    }
  }

  private async ensureDefinition() {
    const existing = await this.prisma.managerFactor.findFirst({
      where: { OR: [{ isDefault: true }, { name: DEFAULT_FACTOR_NAME }] },
    });
    if (existing) return existing;
    return this.prisma.managerFactor.create({
      data: {
        name: DEFAULT_FACTOR_NAME,
        description: 'عامل عمومی مدیر برای نمره ماهانه هر درس. دبیر مقدار را وارد می‌کند، مگر اینکه مدیر یا دبیر برای آن فرمول بگذارد.',
        period: FactorPeriod.MONTHLY,
        kind: FactorKind.INPUT,
        minGrade: 0,
        maxGrade: 20,
        isDefault: true,
      },
    });
  }

  private async allFactors() {
    return this.prisma.managerFactor.findMany({
      include: {
        class: true,
        sources: { include: { source: true }, orderBy: { position: 'asc' } },
        dates: { orderBy: { date: 'asc' } },
        overrides: { include: { class: true, sources: { include: { source: true }, orderBy: { position: 'asc' } } } },
      },
    });
  }

  private async factorOrThrow(id: string) {
    const factor = await this.prisma.managerFactor.findUnique({
      where: { id },
      include: {
        class: true,
        sources: { include: { source: true }, orderBy: { position: 'asc' } },
        dates: { orderBy: { date: 'asc' } },
        overrides: { include: { class: true, sources: { include: { source: true }, orderBy: { position: 'asc' } } } },
      },
    });
    if (!factor) throw new NotFoundException('عامل مدیر یافت نشد');
    return factor;
  }

  private definitionData(dto: UpsertManagerFactorDto, scope: Scope, isDefault: boolean) {
    return {
      name: dto.name.trim(),
      description: dto.description?.trim() || null,
      period: dto.period,
      kind: dto.kind,
      minGrade: dto.minGrade ?? null,
      maxGrade: dto.maxGrade ?? null,
      operation: dto.kind === FactorKind.CALCULATED ? dto.operation : null,
      scaleToMax: dto.kind === FactorKind.CALCULATED && dto.operation === FactorOperation.SCALE ? dto.scaleToMax : null,
      isDefault,
      overall: Boolean(scope.overall),
      classId: scope.overall ? null : scope.classId,
      courseName: scope.overall ? null : scope.courseName,
      sources: { create: this.sourceLinks(dto) },
      dates: {
        create: (dto.period === FactorPeriod.OCCASIONAL && scope.classId && scope.courseName ? this.normalizeDates(dto.eventDates) : []).map((date) => ({ date })),
      },
    };
  }

  private sourceLinks(dto: { kind: 'INPUT' | 'CALCULATED' | FactorKind; sources?: Array<{ sourceId: string; position: number }> }) {
    if (dto.kind !== FactorKind.CALCULATED) return [];
    return [...(dto.sources ?? [])]
      .sort((a, b) => a.position - b.position)
      .map((source, position) => ({ sourceId: source.sourceId, position }));
  }

  private async assertScope(classId?: string | null, courseName?: string | null, overall?: boolean): Promise<Scope> {
    if (overall) {
      if (classId || courseName?.trim()) throw new BadRequestException('نمره کلی به کلاس یا درس وابسته نیست');
      return { classId: null, courseName: null, overall: true };
    }
    const scope = {
      classId: classId || null,
      courseName: courseName?.trim() || null,
      overall: false,
    };
    if (scope.classId) {
      const row = await this.prisma.schoolClass.findUnique({ where: { id: scope.classId } });
      if (!row) throw new NotFoundException('کلاس یافت نشد');
    }
    if (scope.courseName) {
      const lesson = await this.prisma.lesson.findFirst({
        where: {
          courseName: scope.courseName,
          ...(scope.classId ? { classCycle: { classId: scope.classId } } : {}),
        },
      });
      if (!lesson) throw new NotFoundException('این درس برای محدوده انتخاب‌شده یافت نشد');
    }
    return scope;
  }

  private assertNarrower(factor: Scope, scope: Scope) {
    if (factor.classId && factor.courseName) {
      throw new BadRequestException('عامل ویژه یک کلاس و درس، استثنای جدا ندارد. همان عامل را ویرایش کنید');
    }
    if (!scope.classId && !scope.courseName) {
      throw new BadRequestException('برای استثنا یک کلاس، یک درس، یا هر دو را انتخاب کنید');
    }
    if (factor.courseName && !factor.classId) {
      if (scope.courseName !== factor.courseName || !scope.classId) {
        throw new BadRequestException('استثنای این عامل فقط برای یک کلاس از همین درس است');
      }
    }
    if (factor.classId && !factor.courseName) {
      if (scope.classId !== factor.classId || !scope.courseName) {
        throw new BadRequestException('استثنای این عامل فقط برای یک درس از همین کلاس است');
      }
    }
    if (!this.covers(factor, scope) && (factor.classId || factor.courseName)) {
      throw new BadRequestException('استثنا خارج از محدوده این عامل است');
    }
  }

  private async assertFormula(
    dto: { period?: FactorPeriod | 'DAILY' | 'MONTHLY' | 'OCCASIONAL'; kind: FactorKind | 'INPUT' | 'CALCULATED'; operation?: FactorOperation | 'SUM' | 'SUBTRACT' | 'MULTIPLY' | 'DIVIDE' | 'AVERAGE' | 'SCALE'; scaleToMax?: number | null; minGrade?: number | null; maxGrade?: number | null; sources?: Array<{ sourceId: string }> },
    scope: Scope,
    selfId: string | null,
    factors?: FactorRow[],
  ) {
    if (dto.minGrade != null && dto.maxGrade != null && dto.minGrade >= dto.maxGrade) {
      throw new BadRequestException('کمینه نمره باید از بیشینه کمتر باشد');
    }
    const rows = factors ?? await this.allFactors();
    const sources = dto.kind === FactorKind.INPUT ? [] : (dto.sources ?? []);
    if (scope.overall) {
      this.assertOverallFormula(dto, rows, selfId);
      return;
    }
    if (dto.kind === FactorKind.INPUT && ((dto.sources?.length ?? 0) > 0 || dto.operation)) {
      throw new BadRequestException('عامل ورودی فرمول ندارد');
    }
    const selected = sources.map((source) => {
      const row = rows.find((item) => item.id === source.sourceId);
      if (!row) throw new BadRequestException('عامل انتخاب‌شده یافت نشد');
      if (row.id === selfId) throw new BadRequestException('عامل نمی‌تواند از خودش محاسبه شود');
      if (row.overall) throw new BadRequestException('نمره کلی فقط خودش از نمره کلاس‌ها و درس‌ها ساخته می‌شود');
      if (!this.covers(row, scope)) throw new BadRequestException(`عامل «${row.name}» در همه این محدوده وجود ندارد`);
      return row;
    });
    if (new Set(selected.map((row) => row.id)).size !== selected.length) {
      throw new BadRequestException('یک عامل دو بار در فرمول آمده است');
    }
    const period = (dto.period ?? rows.find((row) => row.id === selfId)?.period) as FactorPeriod;
    if (dto.kind === FactorKind.CALCULATED) {
      const operation = dto.operation as FactorOperation | undefined;
      if (!operation) throw new BadRequestException('عملگر فرمول را انتخاب کنید');
      if (operation === FactorOperation.SCALE) {
        if (selected.length !== 1 || dto.scaleToMax == null || dto.scaleToMax <= 0) {
          throw new BadRequestException('تبدیل سقف به یک عامل و سقف جدید بزرگ‌تر از صفر نیاز دارد');
        }
      } else if (OPS_TWO.has(operation)) {
        if (selected.length !== 2) throw new BadRequestException('این عملگر دقیقاً دو عامل می‌خواهد');
      } else if (selected.length < 1) {
        throw new BadRequestException('حداقل یک عامل برای فرمول لازم است');
      }
      if (period === FactorPeriod.DAILY && selected.some((row) => row.period !== FactorPeriod.DAILY)) {
        throw new BadRequestException('عامل روزانه فقط از عوامل روزانه محاسبه می‌شود');
      }
      if (period === FactorPeriod.OCCASIONAL && selected.some((row) => row.period !== FactorPeriod.OCCASIONAL)) {
        throw new BadRequestException('عامل موردی فقط از عوامل موردی همان تاریخ محاسبه می‌شود');
      }
      const dated = selected.filter((row) => row.period !== FactorPeriod.MONTHLY);
      if (period === FactorPeriod.MONTHLY && dated.length && (!OPS_BATCH.has(operation) || selected.length !== 1)) {
        throw new BadRequestException('نمره ماهانه فقط با جمع یا میانگین یک عامل روزانه یا موردی در کل ماه از نمره‌های تاریخ‌دار محاسبه می‌شود');
      }
    }
    const previewId = selfId ?? '__new__';
    const graph = new Map<string, string[]>();
    const visible = rows.filter((row) => row.id === selfId || this.covers(row, scope));
    for (const row of visible) {
      const override = row.id === selfId && dto.kind
        ? null
        : this.bestOverrideForScope(row.overrides, scope);
      const usingDto = row.id === selfId;
      const kind = usingDto ? dto.kind : (override?.kind ?? row.kind);
      const ids = kind === FactorKind.CALCULATED
        ? (usingDto ? selected.map((item) => item.id) : (override ? override.sources : row.sources).map((source) => source.sourceId))
        : [];
      graph.set(row.id, ids.filter((sourceId) => sourceId === previewId || visible.some((item) => item.id === sourceId)));
    }
    if (!selfId) graph.set(previewId, selected.map((row) => row.id));
    const visiting = new Set<string>();
    const visit = (id: string) => {
      if (visiting.has(id)) throw new BadRequestException('فرمول عوامل مدیر حلقه دارد');
      visiting.add(id);
      for (const next of graph.get(id) ?? []) visit(next);
      visiting.delete(id);
    };
    for (const id of graph.keys()) visit(id);
  }

  private async removeInstancesOutside(id: string, scope: Scope) {
    const instances = await this.prisma.gradeFactor.findMany({ where: { managerFactorId: id } });
    const outside = instances.filter((row) => !this.matches(scope, row.classId, row.courseName));
    if (!outside.length) return;
    const ids = outside.map((row) => row.id);
    const grades = await this.prisma.gradeEntry.count({ where: { factorId: { in: ids } } });
    if (grades > 0) throw new BadRequestException('خارج از محدوده جدید نمره ثبت شده و محدوده قابل کوچک شدن نیست');
    await this.prisma.gradeFactorSource.deleteMany({ where: { OR: [{ factorId: { in: ids } }, { sourceId: { in: ids } }] } });
    await this.prisma.gradeFactor.deleteMany({ where: { id: { in: ids } } });
  }

  private matches(scope: Scope, classId: string, courseName: string) {
    if (scope.overall) return false;
    if (scope.classId && scope.classId !== classId) return false;
    if (scope.courseName && scope.courseName !== courseName) return false;
    return true;
  }

  private covers(factor: Scope, scope: Scope) {
    if (factor.classId && factor.classId !== scope.classId) return false;
    if (factor.courseName && factor.courseName !== scope.courseName) return false;
    if (!scope.classId && factor.classId) return false;
    if (!scope.courseName && factor.courseName) return false;
    return true;
  }

  private sameScope(left: Scope, right: Scope) {
    return (left.classId ?? null) === (right.classId ?? null) && (left.courseName ?? null) === (right.courseName ?? null);
  }

  private rank(scope: Scope) {
    return (scope.classId ? 2 : 0) + (scope.courseName ? 1 : 0);
  }

  private bestOverride(overrides: FactorRow['overrides'], classId: string, courseName: string) {
    return [...overrides]
      .filter((override) => this.matches(override, classId, courseName))
      .sort((a, b) => this.rank(b) - this.rank(a))[0] ?? null;
  }

  private bestOverrideForScope(overrides: FactorRow['overrides'], scope: Scope) {
    return [...overrides]
      .filter((override) => this.covers(override, scope))
      .sort((a, b) => this.rank(b) - this.rank(a))[0] ?? null;
  }

  private effective(factor: FactorRow, classId: string, courseName: string) {
    const override = this.bestOverride(factor.overrides, classId, courseName);
    if (!override) {
      return {
        kind: factor.kind,
        operation: factor.operation,
        scaleToMax: factor.scaleToMax,
        sources: factor.sources.map((source) => source.sourceId),
      };
    }
    return {
      kind: override.kind,
      operation: override.operation,
      scaleToMax: override.scaleToMax,
      sources: override.sources.map((source) => source.sourceId),
    };
  }

  private ordered(factors: FactorRow[], classId: string, courseName: string) {
    const byId = new Map(factors.map((factor) => [factor.id, factor]));
    const visiting = new Set<string>();
    const done = new Set<string>();
    const result: FactorRow[] = [];
    const visit = (id: string) => {
      if (done.has(id)) return;
      if (visiting.has(id)) throw new BadRequestException('فرمول عوامل مدیر حلقه دارد');
      visiting.add(id);
      const factor = byId.get(id);
      if (factor) {
        for (const sourceId of this.effective(factor, classId, courseName).sources) {
          if (byId.has(sourceId)) visit(sourceId);
        }
      }
      visiting.delete(id);
      done.add(id);
      if (factor) result.push(factor);
    };
    for (const factor of factors) visit(factor.id);
    return result;
  }

  private draftFactor(dto: UpsertManagerFactorDto, scope: Scope, id: string): FactorRow {
    return {
      id,
      name: dto.name.trim(),
      description: dto.description?.trim() || null,
      period: dto.period,
      kind: dto.kind,
      minGrade: dto.minGrade == null ? null : new Prisma.Decimal(dto.minGrade),
      maxGrade: dto.maxGrade == null ? null : new Prisma.Decimal(dto.maxGrade),
      operation: dto.kind === 'CALCULATED' ? (dto.operation as FactorOperation) ?? null : null,
      scaleToMax: dto.kind === 'CALCULATED' && dto.operation === 'SCALE' && dto.scaleToMax != null ? new Prisma.Decimal(dto.scaleToMax) : null,
      isDefault: false,
      onReportCard: false,
      overall: Boolean(scope.overall),
      classId: scope.classId,
      courseName: scope.courseName,
      createdAt: new Date(),
      updatedAt: new Date(),
      class: null,
      sources: (dto.kind === 'CALCULATED' ? dto.sources ?? [] : []).map((source, position) => ({
        factorId: id,
        sourceId: source.sourceId,
        position,
        source: {
          id: source.sourceId,
          name: '',
          description: null,
          period: dto.period,
          kind: FactorKind.INPUT,
          minGrade: new Prisma.Decimal(0),
          maxGrade: new Prisma.Decimal(20),
          operation: null,
          scaleToMax: null,
          isDefault: false,
          onReportCard: false,
          overall: false,
          classId: null,
          courseName: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      })),
      overrides: [],
      dates: (dto.period === FactorPeriod.OCCASIONAL && scope.classId && scope.courseName ? this.normalizeDates(dto.eventDates) : []).map((date) => ({
        factorId: id,
        date,
      })),
    } as FactorRow;
  }

  private async preflight(mutator: (factors: FactorRow[]) => FactorRow[]) {
    const factors = mutator(await this.allFactors());
    const lessons = await this.prisma.lesson.findMany({
      select: { courseName: true, classCycle: { select: { classId: true } } },
    });
    const seen = new Set<string>();
    for (const lesson of lessons) {
      const classId = lesson.classCycle.classId;
      const courseName = lesson.courseName;
      const key = `${classId}:${courseName}`;
      if (seen.has(key)) continue;
      seen.add(key);
      this.ordered(
        factors.filter((factor) => this.matches(factor, classId, courseName)),
        classId,
        courseName,
      );
    }
  }

  private serialize(factor: FactorRow) {
    return {
      id: factor.id,
      name: factor.name,
      description: factor.description,
      period: factor.period,
      kind: factor.kind,
      eventDates: factor.dates.map((item) => item.date),
      minGrade: this.optionalNum(factor.minGrade),
      maxGrade: this.optionalNum(factor.maxGrade),
      operation: factor.operation,
      scaleToMax: factor.scaleToMax == null ? null : this.num(factor.scaleToMax),
      isDefault: factor.isDefault,
      overall: factor.overall,
      classId: factor.classId,
      courseName: factor.courseName,
      className: factor.class?.name ?? null,
      scope: this.scopeLabel(factor),
      sources: factor.sources.map((source) => ({
        sourceId: source.sourceId,
        position: source.position,
        name: source.source.name,
      })),
      overrides: factor.overrides.map((override) => ({
        id: override.id,
        classId: override.classId,
        courseName: override.courseName,
        className: override.class?.name ?? null,
        scope: this.scopeLabel(override),
        kind: override.kind,
        operation: override.operation,
        scaleToMax: override.scaleToMax == null ? null : this.num(override.scaleToMax),
        sources: override.sources.map((source) => ({
          sourceId: source.sourceId,
          position: source.position,
          name: source.source.name,
        })),
      })),
    };
  }

  private scopeLabel(scope: Scope) {
    if (scope.overall) return 'نمره کلی دانش‌آموز';
    if (!scope.classId && !scope.courseName) return 'همه کلاس‌ها و درس‌ها';
    if (scope.classId && scope.courseName) return 'یک کلاس و یک درس';
    if (scope.classId) return 'همه درس‌های یک کلاس';
    return 'یک درس در همه کلاس‌ها';
  }

  async grades(id: string, classId: string, month: string) {
    const factor = await this.inputOverallOrThrow(id);
    const bounds = this.monthOrThrow(month);
    const schoolClass = await this.prisma.schoolClass.findUnique({ where: { id: classId }, select: { name: true } });
    if (!schoolClass) throw new NotFoundException('کلاس یافت نشد');
    const students = await this.enrolledStudents(classId, bounds.start, bounds.end);
    const stored = students.length
      ? await this.prisma.managerFactorGrade.findMany({
        where: { factorId: id, periodKey: bounds.key, studentId: { in: students.map((student) => student.id) } },
      })
      : [];
    return {
      className: schoolClass.name,
      month: bounds.key,
      minGrade: this.optionalNum(factor.minGrade),
      maxGrade: this.optionalNum(factor.maxGrade),
      students: students.map((student) => ({
        ...student,
        value: this.optionalNum(stored.find((entry) => entry.studentId === student.id)?.value),
      })),
    };
  }

  async saveGrades(id: string, dto: SaveOverallGradesDto) {
    await this.inputOverallOrThrow(id);
    const bounds = this.monthOrThrow(dto.month);
    const students = await this.enrolledStudents(dto.classId, bounds.start, bounds.end);
    const allowed = new Set(students.map((student) => student.id));
    const seen = new Set<string>();
    for (const entry of dto.entries) {
      if (seen.has(entry.studentId)) throw new BadRequestException('دانش‌آموز تکراری است');
      seen.add(entry.studentId);
      if (!allowed.has(entry.studentId)) throw new BadRequestException('دانش‌آموز در این کلاس و ماه نیست');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`overall-input:${id}:${bounds.key}`}))`;
      for (const entry of dto.entries) {
        if (entry.value == null) {
          await tx.managerFactorGrade.deleteMany({ where: { factorId: id, studentId: entry.studentId, periodKey: bounds.key } });
          continue;
        }
        await tx.managerFactorGrade.upsert({
          where: { factorId_studentId_periodKey: { factorId: id, studentId: entry.studentId, periodKey: bounds.key } },
          update: { value: entry.value },
          create: { factorId: id, studentId: entry.studentId, periodKey: bounds.key, value: entry.value },
        });
      }
    });
    return this.grades(id, dto.classId, bounds.key);
  }

  private async inputOverallOrThrow(id: string) {
    const factor = await this.factorOrThrow(id);
    if (!factor.overall || factor.kind !== FactorKind.INPUT) {
      throw new BadRequestException('فقط نمره کلی ورودی از اینجا ثبت می‌شود');
    }
    return factor;
  }

  private monthOrThrow(month: string) {
    try {
      return jalaliMonthBounds(month);
    } catch {
      throw new BadRequestException('ماه شمسی نامعتبر است');
    }
  }

  private async enrolledStudents(classId: string, start: Date, end: Date) {
    const rows = await this.prisma.classStudent.findMany({
      where: { classId, startDate: { lte: end }, endDate: { gte: start } },
      select: { student: { select: { id: true, firstName: true, lastName: true, nationalCode: true } } },
    });
    const unique = new Map(rows.map((row) => [row.student.id, row.student]));
    return [...unique.values()].sort((a, b) => a.lastName.localeCompare(b.lastName, 'fa') || a.firstName.localeCompare(b.firstName, 'fa'));
  }

  async recalculateOverall(studentIds: string[], month: string, tx?: Prisma.TransactionClient) {
    const ids = [...new Set(studentIds)];
    if (!ids.length || !/^\d{4}\/\d{2}$/.test(month)) return;
    const run = async (db: Prisma.TransactionClient) => {
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`overall:${month}`}))`;
      const factors = await db.managerFactor.findMany({
        where: { overall: true, kind: FactorKind.CALCULATED, period: FactorPeriod.MONTHLY },
        include: { sources: { orderBy: { position: 'asc' } } },
      });
      if (!factors.length) return;
      const bounds = jalaliMonthBounds(month);
      for (const studentId of ids) {
        const enrollments = await db.classStudent.findMany({
          where: { studentId, startDate: { lte: bounds.end }, endDate: { gte: bounds.start } },
          select: { classId: true },
        });
        const classIds = [...new Set(enrollments.map((row) => row.classId))];
        for (const factor of factors) {
          const sourceId = factor.sources[0]?.sourceId;
          const operation = factor.operation;
          if (!sourceId || (operation !== FactorOperation.SUM && operation !== FactorOperation.AVERAGE)) {
            await db.managerFactorGrade.deleteMany({ where: { factorId: factor.id, studentId, periodKey: month } });
            continue;
          }
          const instances = classIds.length
            ? await db.gradeFactor.findMany({
              where: { managerFactorId: sourceId, classId: { in: classIds } },
              select: { id: true },
            })
            : [];
          const entries = instances.length
            ? await db.gradeEntry.findMany({
              where: { factorId: { in: instances.map((row) => row.id) }, studentId, periodKey: month },
              select: { value: true },
            })
            : [];
          if (!entries.length) {
            await db.managerFactorGrade.deleteMany({ where: { factorId: factor.id, studentId, periodKey: month } });
            continue;
          }
          const values = entries.map((entry) => Number(entry.value));
          const total = values.reduce((sum, value) => sum + value, 0);
          const value = this.round2(operation === FactorOperation.SUM ? total : total / values.length);
          await db.managerFactorGrade.upsert({
            where: { factorId_studentId_periodKey: { factorId: factor.id, studentId, periodKey: month } },
            update: { value },
            create: { factorId: factor.id, studentId, periodKey: month, value },
          });
        }
      }
    };
    if (tx) {
      await run(tx);
      return;
    }
    await this.prisma.$transaction((inner) => run(inner));
  }

  private assertOverallFormula(
    dto: { period?: FactorPeriod | 'DAILY' | 'MONTHLY' | 'OCCASIONAL'; kind: FactorKind | 'INPUT' | 'CALCULATED'; operation?: FactorOperation | 'SUM' | 'SUBTRACT' | 'MULTIPLY' | 'DIVIDE' | 'AVERAGE' | 'SCALE'; sources?: Array<{ sourceId: string }> },
    rows: FactorRow[],
    selfId: string | null,
  ) {
    if (dto.period !== FactorPeriod.MONTHLY) throw new BadRequestException('نمره کلی ماهانه است');
    if (dto.kind === FactorKind.INPUT) {
      if ((dto.sources?.length ?? 0) > 0 || dto.operation) throw new BadRequestException('عامل ورودی فرمول ندارد');
      return;
    }
    if (dto.operation !== FactorOperation.SUM && dto.operation !== FactorOperation.AVERAGE) {
      throw new BadRequestException('نمره کلی فقط جمع یا میانگین نمره هر کلاس و درس است');
    }
    const sources = dto.sources ?? [];
    if (sources.length !== 1) throw new BadRequestException('نمره کلی از یک عامل ماهانه محاسبه می‌شود');
    const source = rows.find((row) => row.id === sources[0].sourceId);
    if (!source || source.id === selfId) throw new BadRequestException('عامل ماهانه مبدأ یافت نشد');
    if (source.overall) throw new BadRequestException('نمره کلی نمی‌تواند از نمره کلی دیگری ساخته شود');
    if (source.period !== FactorPeriod.MONTHLY) throw new BadRequestException('نمره کلی از عامل ماهانه هر کلاس و درس محاسبه می‌شود');
  }

  private round2(value: number) {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  private assertEventDates(dto: { period?: string; eventDates?: string[] }, scope: Scope) {
    const occasional = dto.period === FactorPeriod.OCCASIONAL;
    const pair = Boolean(scope.classId && scope.courseName);
    const dates = this.normalizeDates(dto.eventDates);
    if (occasional && pair && !dates.length) {
      throw new BadRequestException('حداقل یک تاریخ برای عامل موردی این کلاس و درس لازم است');
    }
    if (occasional && !pair && dates.length) {
      throw new BadRequestException('تاریخ‌های عامل موردی برای هر کلاس و درس جدا، در صفحه نمره‌ها ثبت می‌شود');
    }
  }

  private normalizeDates(values?: string[]) {
    const dates = [...new Set(values ?? [])];
    for (const date of dates) this.assertJalali(date);
    return dates.sort();
  }

  private assertJalali(value: string) {
    try {
      parseJalali(value);
    } catch {
      throw new BadRequestException('تاریخ شمسی نامعتبر است');
    }
  }

  private async replaceGradeDates(tx: Prisma.TransactionClient, factorId: string, dates: string[]) {
    const next = [...new Set(dates)].sort();
    const current = await tx.factorEventDate.findMany({ where: { factorId } });
    const removed = current.map((item) => item.date).filter((date) => !next.includes(date));
    if (removed.length) {
      const graded = await tx.gradeEntry.findFirst({ where: { factorId, periodKey: { in: removed } } });
      if (graded) throw new BadRequestException(`برای تاریخ ${graded.periodKey} نمره ثبت شده و قابل حذف نیست`);
    }
    await tx.factorEventDate.deleteMany({ where: { factorId, ...(next.length ? { date: { notIn: next } } : {}) } });
    const existing = new Set(current.map((item) => item.date));
    const added = next.filter((date) => !existing.has(date));
    if (added.length) {
      await tx.factorEventDate.createMany({ data: added.map((date) => ({ factorId, date })) });
    }
  }

  private assertBounds(dto: { kind: string; minGrade?: number | null; maxGrade?: number | null }) {
    if (dto.kind === FactorKind.INPUT && (dto.minGrade == null || dto.maxGrade == null)) {
      throw new BadRequestException('کمینه و بیشینه نمره را وارد کنید');
    }
    if (dto.minGrade != null && dto.maxGrade != null && dto.minGrade >= dto.maxGrade) {
      throw new BadRequestException('کمینه نمره باید از بیشینه کمتر باشد');
    }
  }

  private num(value: Prisma.Decimal | number) {
    return typeof value === 'number' ? value : Number(value);
  }

  private optionalNum(value: Prisma.Decimal | number | null | undefined) {
    if (value == null) return null;
    return this.num(value);
  }

  private rethrowUnique(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new BadRequestException('عاملی با این نام وجود دارد');
    }
    throw error;
  }
}

