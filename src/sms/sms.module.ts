import { Module } from '@nestjs/common';
import { SmsCatalogService } from './sms-catalog.service';
import { SmsController } from './sms.controller';
import { SmsService } from './sms.service';
import { SmsTemplatesService } from './sms-templates.service';

@Module({
  controllers: [SmsController],
  providers: [SmsService, SmsCatalogService, SmsTemplatesService],
  exports: [SmsService],
})
export class SmsModule {}
