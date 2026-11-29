import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Role } from '@prisma/client';
import { AttendanceService } from './attendance.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AuthUser } from '../common/types/auth-user';
import { InformCallDto, JustificationDto, SaveAttendanceDto } from './dto/attendance.dto';

@Controller('attendance')
export class AttendanceController {
  constructor(private attendanceService: AttendanceService) {}

  @Get('session')
  getSession(
    @CurrentUser() user: AuthUser,
    @Query('lessonId') lessonId: string,
    @Query('date') date: string,
  ) {
    return this.attendanceService.getSession(lessonId, date, user);
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Put('bulk')
  save(@CurrentUser() user: AuthUser, @Body() dto: SaveAttendanceDto) {
    return this.attendanceService.save(dto, user);
  }

  @Roles(Role.ADMIN)
  @Post(':id/justification')
  setJustification(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: JustificationDto,
  ) {
    return this.attendanceService.setJustification(id, dto, user);
  }

  @Roles(Role.ADMIN)
  @Delete(':id/justification')
  clearJustification(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.attendanceService.clearJustification(id, user);
  }

  @Roles(Role.ADMIN)
  @Post(':id/inform')
  markCalled(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: InformCallDto,
  ) {
    return this.attendanceService.markCalled(id, dto.note, user);
  }

  @Roles(Role.ADMIN)
  @Delete(':id/inform')
  clearInformed(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.attendanceService.clearInformed(id, user);
  }
}
