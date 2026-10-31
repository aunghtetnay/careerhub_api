import { Global, Module } from '@nestjs/common';
import { StorageService } from './storage.service.js';

// Global, same as `MailModule` — cross-cutting infrastructure any module can
// use, not a per-feature concern to re-import each time.
@Global()
@Module({
  providers: [StorageService],
  exports: [StorageService],
})
export class StorageModule {}
