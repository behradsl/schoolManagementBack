import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { CookieOptions, Response } from 'express';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { LoginDto } from './dto/login.dto';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
    private config: ConfigService,
  ) {}

  private cookieOptions(): CookieOptions {
    const production = this.config.get('NODE_ENV') === 'production';
    const secureSetting = this.config.get<string>('COOKIE_SECURE');
    const secure =
      secureSetting === 'true' || (secureSetting !== 'false' && production);
    return {
      httpOnly: true,
      secure,
      sameSite: secure ? 'strict' : 'lax',
      path: '/',
      maxAge: SEVEN_DAYS_MS,
    };
  }

  async login(dto: LoginDto, res: Response) {
    const user = await this.prisma.user.findUnique({
      where: { username: dto.username.trim() },
      include: { teacher: true },
    });
    if (!user) {
      this.logger.warn(`login failed user=${dto.username.trim()}`);
      throw new UnauthorizedException('نام کاربری یا رمز عبور نادرست است');
    }
    const ok = await bcrypt.compare(dto.password, user.password);
    if (!ok) {
      this.logger.warn(`login failed user=${user.username} id=${user.id}`);
      throw new UnauthorizedException('نام کاربری یا رمز عبور نادرست است');
    }
    const accessToken = await this.jwt.signAsync({
      sub: user.id,
      username: user.username,
      role: user.role,
      teacherId: user.teacherId,
    });
    res.cookie('access_token', accessToken, this.cookieOptions());
    return {
      user: {
        id: user.id,
        username: user.username,
        role: user.role,
        teacherId: user.teacherId,
        teacher: user.teacher,
      },
    };
  }

  logout(res: Response) {
    res.clearCookie('access_token', { ...this.cookieOptions(), maxAge: 0 });
    return { success: true };
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { teacher: true },
    });
    if (!user) {
      throw new UnauthorizedException('نشست شما منقضی شده است. لطفاً دوباره وارد شوید');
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
