import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateUserDto, UpdateOwnAccountDto, UpdateUserDto } from './dto/user.dto';

@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService) {}

  async findAll() {
    const users = await this.prisma.user.findMany({
      include: { teacher: true },
      orderBy: { createdAt: 'desc' },
    });
    return users.map(({ password: _password, ...user }) => user);
  }

  async create(dto: CreateUserDto) {
    const exists = await this.prisma.user.findUnique({
      where: { username: dto.username.trim() },
    });
    if (exists) {
      throw new ConflictException('این نام کاربری قبلا ثبت شده است');
    }
    this.assertPasswordConfirmed(dto.password, dto.passwordConfirm, true);
    if (dto.role === Role.TEACHER && !dto.teacherId) {
      throw new BadRequestException('برای کاربر دبیر باید دبیر مرتبط انتخاب شود');
    }
    if (dto.teacherId) {
      const teacher = await this.prisma.teacher.findUnique({
        where: { id: dto.teacherId },
      });
      if (!teacher) throw new NotFoundException('دبیر یافت نشد');
      const taken = await this.prisma.user.findUnique({
        where: { teacherId: dto.teacherId },
      });
      if (taken) {
        throw new ConflictException('برای این دبیر قبلا کاربر تعریف شده است');
      }
    }
    const user = await this.prisma.user.create({
      data: {
        username: dto.username.trim(),
        password: await bcrypt.hash(dto.password, 10),
        role: dto.role,
        teacherId: dto.role === Role.TEACHER ? dto.teacherId : null,
      },
      include: { teacher: true },
    });
    const { password: _password, ...safe } = user;
    return safe;
  }

  async updateOwn(id: string, dto: UpdateOwnAccountDto) {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundException('کاربر یافت نشد');
    const username = dto.username.trim();
    if (!username) throw new BadRequestException('نام کاربری الزامی است');
    const changingPassword =
      dto.password !== undefined ||
      dto.passwordConfirm !== undefined ||
      dto.currentPassword !== undefined;
    if (changingPassword) {
      if (!dto.currentPassword || !dto.password) {
        throw new BadRequestException('برای تغییر رمز، رمز فعلی و رمز جدید را وارد کنید');
      }
      const matches = await bcrypt.compare(dto.currentPassword, user.password);
      if (!matches) throw new BadRequestException('رمز فعلی نادرست است');
      this.assertPasswordConfirmed(dto.password, dto.passwordConfirm, true);
    }
    if (username !== user.username) {
      const exists = await this.prisma.user.findUnique({ where: { username } });
      if (exists) throw new ConflictException('این نام کاربری قبلا ثبت شده است');
    }
    const updated = await this.prisma.user.update({
      where: { id },
      data: {
        username,
        password: changingPassword && dto.password ? await bcrypt.hash(dto.password, 10) : undefined,
      },
      include: { teacher: true },
    });
    const { password: _password, ...safe } = updated;
    return safe;
  }

  async update(id: string, dto: UpdateUserDto) {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundException('کاربر یافت نشد');
    const username = dto.username?.trim();
    if (dto.username !== undefined && !username) {
      throw new BadRequestException('نام کاربری الزامی است');
    }
    if (username && username !== user.username) {
      const exists = await this.prisma.user.findUnique({ where: { username } });
      if (exists) throw new ConflictException('این نام کاربری قبلا ثبت شده است');
    }
    const role = dto.role ?? user.role;
    const changingPassword = dto.password !== undefined || dto.passwordConfirm !== undefined;
    if (changingPassword) {
      this.assertPasswordConfirmed(dto.password, dto.passwordConfirm, true);
    }
    let teacherId: string | null | undefined;
    if (role === Role.ADMIN) {
      teacherId = null;
    } else if (dto.teacherId !== undefined || dto.role === Role.TEACHER) {
      const nextTeacherId = dto.teacherId || user.teacherId;
      if (!nextTeacherId) {
        throw new BadRequestException('برای کاربر دبیر باید دبیر مرتبط انتخاب شود');
      }
      const teacher = await this.prisma.teacher.findUnique({ where: { id: nextTeacherId } });
      if (!teacher) throw new NotFoundException('دبیر یافت نشد');
      const taken = await this.prisma.user.findUnique({ where: { teacherId: nextTeacherId } });
      if (taken && taken.id !== id) {
        throw new ConflictException('برای این دبیر قبلا کاربر تعریف شده است');
      }
      teacherId = nextTeacherId;
    }
    const updated = await this.prisma.user.update({
      where: { id },
      data: {
        username,
        password: changingPassword && dto.password ? await bcrypt.hash(dto.password, 10) : undefined,
        role: dto.role,
        teacherId,
      },
      include: { teacher: true },
    });
    const { password: _password, ...safe } = updated;
    return safe;
  }

  private assertPasswordConfirmed(
    password: string | undefined,
    passwordConfirm: string | undefined,
    required: boolean,
  ) {
    if (!password && !passwordConfirm) {
      if (required) throw new BadRequestException('رمز عبور الزامی است');
      return;
    }
    if (!password || password !== passwordConfirm) {
      throw new BadRequestException('تکرار رمز عبور با رمز عبور یکسان نیست');
    }
  }

  async remove(id: string) {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundException('کاربر یافت نشد');
    await this.prisma.user.delete({ where: { id } });
    return { success: true };
  }
}
