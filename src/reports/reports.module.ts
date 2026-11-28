import { Module } from '@nestjs/common';
import { GradesModule } from '../grades/grades.module';
import { ReportsService } from './reports.service';
import { ReportsController } from './reports.controller';
import { ReportCardsService } from './report-cards.service';

@Module({
  imports: [GradesModule],
  controllers: [ReportsController],
  providers: [ReportsService, ReportCardsService],
})
export class ReportsModule {}
