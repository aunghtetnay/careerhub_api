import { Global, Module } from '@nestjs/common';
import { MailService } from './mail.service.js';

// Global, same as `PrismaModule` — cross-cutting infrastructure any module
// can send mail through, not a per-feature concern to re-import each time.
@Global()
@Module({
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
