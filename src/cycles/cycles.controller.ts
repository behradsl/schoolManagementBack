import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { CyclesService } from './cycles.service';
import {
  CreateClassCycleDto,
  CreateCycleDto,
  SetLessonsDto,
  UpdateClassCycleDto,
  UpdateCycleDto,
} from './dto/cycle.dto';
import { Roles } from '../common/decorators/roles.decorator';

@Controller()
export class CyclesController {
  constructor(private cyclesService: CyclesService) {}

  @Get('cycles')
  findAll() {
    return this.cyclesService.findAll();
  }

  @Get('cycles/:id')
  findOne(@Param('id') id: string) {
    return this.cyclesService.findOne(id);
  }

  @Roles(Role.ADMIN)
  @Post('cycles')
  create(@Body() dto: CreateCycleDto) {
    return this.cyclesService.create(dto);
  }

  @Roles(Role.ADMIN)
  @Patch('cycles/:id')
  update(@Param('id') id: string, @Body() dto: UpdateCycleDto) {
    return this.cyclesService.update(id, dto);
  }

  @Roles(Role.ADMIN)
  @Delete('cycles/:id')
  remove(@Param('id') id: string) {
    return this.cyclesService.remove(id);
  }

  @Get('class-cycles/:id')
  getClassCycle(@Param('id') id: string) {
    return this.cyclesService.getClassCycle(id);
  }

  @Roles(Role.ADMIN)
  @Post('class-cycles')
  createClassCycle(@Body() dto: CreateClassCycleDto) {
    return this.cyclesService.createClassCycle(dto);
  }

  @Roles(Role.ADMIN)
  @Patch('class-cycles/:id')
  updateClassCycle(@Param('id') id: string, @Body() dto: UpdateClassCycleDto) {
    return this.cyclesService.updateClassCycle(id, dto);
  }

  @Roles(Role.ADMIN)
  @Delete('class-cycles/:id')
  removeClassCycle(@Param('id') id: string) {
    return this.cyclesService.removeClassCycle(id);
  }

  @Roles(Role.ADMIN)
  @Put('class-cycles/:id/lessons')
  setLessons(@Param('id') id: string, @Body() dto: SetLessonsDto) {
    return this.cyclesService.setLessons(id, dto);
  }
}
