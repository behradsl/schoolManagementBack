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
  CreateCalendarExceptionDto,
  CreateClassCycleDto,
  CreateCycleDto,
  SetLessonsDto,
  UpdateCalendarExceptionDto,
  UpdateClassCycleDto,
  UpdateCycleDto,
} from './dto/cycle.dto';
import { Roles } from '../common/decorators/roles.decorator';

@Controller()
export class CyclesController {
  constructor(private cyclesService: CyclesService) {}

  @Roles(Role.ADMIN)
  @Get('calendar-exceptions')
  listExceptions() {
    return this.cyclesService.listExceptions();
  }

  @Roles(Role.ADMIN)
  @Post('calendar-exceptions')
  createException(@Body() dto: CreateCalendarExceptionDto) {
    return this.cyclesService.createException(dto);
  }

  @Roles(Role.ADMIN)
  @Patch('calendar-exceptions/:id')
  updateException(@Param('id') id: string, @Body() dto: UpdateCalendarExceptionDto) {
    return this.cyclesService.updateException(id, dto);
  }

  @Roles(Role.ADMIN)
  @Delete('calendar-exceptions/:id')
  removeException(@Param('id') id: string) {
    return this.cyclesService.removeException(id);
  }

  @Roles(Role.ADMIN)
  @Get('cycles')
  findAll() {
    return this.cyclesService.findAll();
  }

  @Roles(Role.ADMIN)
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

  @Roles(Role.ADMIN)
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
