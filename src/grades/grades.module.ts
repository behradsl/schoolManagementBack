import { Module } from '@nestjs/common';
import { GradesController } from './grades.controller';
import { GradesService } from './grades.service';
import { ManagerFactorsController } from './manager-factors.controller';
import { ManagerFactorsService } from './manager-factors.service';

@Module({
  controllers: [GradesController, ManagerFactorsController],
  providers: [GradesService, ManagerFactorsService],
  exports: [GradesService, ManagerFactorsService],
})
export class GradesModule {}
