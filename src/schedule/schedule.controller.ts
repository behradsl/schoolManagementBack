import { Controller, Get, Query } from '@nestjs/common';
import { ScheduleService } from './schedule.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthUser } from '../common/types/auth-user';

@Controller('schedule')
export class ScheduleController {
  constructor(private scheduleService: ScheduleService) {}

  @Get()
  getDay(
    @CurrentUser() user: AuthUser,
    @Query('date') date: string,
    @Query('classId') classId?: string,
    @Query('teacherId') teacherId?: string,
  ) {
    return this.scheduleService.getDaySchedule(date, user, classId, teacherId);
  }
}
