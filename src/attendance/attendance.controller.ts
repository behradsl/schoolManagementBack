import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AttendanceService } from './attendance.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthUser } from '../common/types/auth-user';
import { JustificationDto, SaveAttendanceDto } from './dto/attendance.dto';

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

  @Post(':id/justification')
  setJustification(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: JustificationDto,
  ) {
    return this.attendanceService.setJustification(id, dto, user);
  }
}
