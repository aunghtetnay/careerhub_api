import { Global, Module } from '@nestjs/common';
import { NotificationsService } from './notifications.service.js';

// Global, same as `MailModule` — every feature module that changes something
// a candidate cares about (interviews, offers, candidates, portal) notifies
// through this one service rather than re-importing it each time.
@Global()
@Module({
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
