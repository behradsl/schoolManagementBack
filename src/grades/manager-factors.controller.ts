import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { Role } from '@prisma/client';
import { Roles } from '../common/decorators/roles.decorator';
import { ManagerFactorsService } from './manager-factors.service';
import { SaveOverallGradesDto, UpsertManagerFactorDto, UpsertManagerOverrideDto } from './dto/manager-factor.dto';

@Controller('manager-factors')
@Roles(Role.ADMIN)
export class ManagerFactorsController {
  constructor(private factors: ManagerFactorsService) {}

  @Get()
  list() {
    return this.factors.list();
  }

  @Post()
  create(@Body() dto: UpsertManagerFactorDto) {
    return this.factors.create(dto);
  }

  @Get(':id/grades')
  grades(@Param('id') id: string, @Query('classId') classId = '', @Query('month') month = '') {
    return this.factors.grades(id, classId, month);
  }

  @Put(':id/grades')
  saveGrades(@Param('id') id: string, @Body() dto: SaveOverallGradesDto) {
    return this.factors.saveGrades(id, dto);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpsertManagerFactorDto) {
    return this.factors.update(id, dto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.factors.remove(id);
  }

  @Post(':id/overrides')
  saveOverride(@Param('id') id: string, @Body() dto: UpsertManagerOverrideDto) {
    return this.factors.saveOverride(id, dto);
  }

  @Delete('overrides/:id')
  removeOverride(@Param('id') id: string) {
    return this.factors.removeOverride(id);
  }
}
