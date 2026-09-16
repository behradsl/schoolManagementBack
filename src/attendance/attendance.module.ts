import { Module } from '@nestjs/common';
import { AttendanceService } from './attendance.service';
import { AttendanceController } from './attendance.controller';
import { SmsModule } from '../sms/sms.module';
import { CyclesModule } from '../cycles/cycles.module';

@Module({
  imports: [SmsModule, CyclesModule],
  controllers: [AttendanceController],
  providers: [AttendanceService],
})
export class AttendanceModule {}
