import { Module } from '@nestjs/common';
import { CandidatesController } from './candidates.controller.js';
import { CandidateNotesService } from './candidate-notes.service.js';
import { CandidatesService } from './candidates.service.js';

@Module({
  controllers: [CandidatesController],
  providers: [CandidatesService, CandidateNotesService],
})
export class CandidatesModule {}
