import { Controller, Get, Param, Query } from '@nestjs/common';
import { QueryPublicJobsDto } from './dto/query-public-jobs.dto.js';
import { JobsService } from './jobs.service.js';

// No guards at all, deliberately — same "no decorators = public" convention
// `AuthController`'s register/login routes already use. The public job board
// (`web/…/features/marketing`) has no session, so these are the job routes
// that must stay reachable without one.
@Controller('public/jobs')
export class PublicJobsController {
  constructor(private readonly jobs: JobsService) {}

  /** `{ items, total, page, pageSize }` — filtered and paginated server-side. */
  @Get()
  list(@Query() query: QueryPublicJobsDto) {
    return this.jobs.listPublic(query);
  }

  // Declared before `:id` so "facets" is never read as a job id.
  @Get('facets')
  facets() {
    return this.jobs.publicFacets();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.jobs.findPublic(id);
  }
}
