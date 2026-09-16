import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { LoginDto } from './dto/login.dto';

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
  ) {}

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { username: dto.username.trim() },
      include: { teacher: true },
    });
    if (!user) {
      throw new UnauthorizedException('نام کاربری یا رمز عبور نادرست است');
    }
    const ok = await bcrypt.compare(dto.password, user.password);
    if (!ok) {
      throw new UnauthorizedException('نام کاربری یا رمز عبور نادرست است');
    }
    const accessToken = await this.jwt.signAsync({
      sub: user.id,
      username: user.username,
      role: user.role,
      teacherId: user.teacherId,
    });
    return {
      accessToken,
      user: {
        id: user.id,
        username: user.username,
        role: user.role,
        teacherId: user.teacherId,
        teacher: user.teacher,
      },
    };
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { teacher: true },
    });
    if (!user) {
      throw new UnauthorizedException('کاربر یافت نشد');
    }
    return {
      id: user.id,
      username: user.username,
      role: user.role,
      teacherId: user.teacherId,
      teacher: user.teacher,
    };
  }
}
