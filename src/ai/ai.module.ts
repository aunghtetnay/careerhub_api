import { Global, Module } from '@nestjs/common';
import { GeminiService } from './gemini.service.js';

// Global, same as `StorageModule`/`MailModule` — infrastructure any feature
// module can inject without re-importing.
@Global()
@Module({
  providers: [GeminiService],
  exports: [GeminiService],
})
export class AiModule {}
