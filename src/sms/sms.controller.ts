import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { Role } from '@prisma/client';
import { Roles } from '../common/decorators/roles.decorator';
import { PreviewSmsDto, SaveSmsTemplateDto, SendSmsDto } from './dto/sms.dto';
import { SmsCatalogService } from './sms-catalog.service';
import { SmsTemplatesService } from './sms-templates.service';

@Controller('sms')
@Roles(Role.ADMIN)
export class SmsController {
  constructor(
    private catalog: SmsCatalogService,
    private templates: SmsTemplatesService,
  ) {}

  @Get('catalog')
  catalogOf() {
    return this.catalog.catalog();
  }

  @Get('templates')
  templatesOf() {
    return this.templates.list();
  }

  @Get('templates/code/:code')
  templateByCode(@Param('code') code: string) {
    return this.templates.getByCode(code);
  }

  @Post('templates')
  create(@Body() dto: SaveSmsTemplateDto) {
    return this.templates.create(dto);
  }

  @Get('messages')
  messages() {
    return this.templates.listMessages();
  }

  @Post('messages/refresh')
  refreshMessages() {
    return this.templates.refreshDeliveries();
  }

  @Post('messages')
  sendOne(@Body() dto: SendSmsDto) {
    return this.templates.sendOne(dto.phone, dto.text);
  }

  @Patch('templates/:id')
  update(@Param('id') id: string, @Body() dto: SaveSmsTemplateDto) {
    return this.templates.update(id, dto);
  }

  @Delete('templates/:id')
  remove(@Param('id') id: string) {
    return this.templates.remove(id);
  }

  @Post('templates/:id/preview')
  preview(@Param('id') id: string, @Body() dto: PreviewSmsDto) {
    return this.templates.preview(id, dto.filters ?? [], dto.recordIds);
  }

  @Post('templates/:id/send')
  send(@Param('id') id: string, @Body() dto: PreviewSmsDto) {
    return this.templates.sendTemplate(id, dto.filters ?? [], dto.recordIds);
  }
}
