import { Body, Controller, Post } from '@nestjs/common';
import { CreateDemoRequestDto } from './dto/create-demo-request.dto.js';
import { DemoRequestsService } from './demo-requests.service.js';
import { ThrottleMail } from '../common/throttle.js';

// No guards at all, deliberately — same "no decorators = public" convention
// `PublicJobsController` already established. The `/employers` marketing
// page has no session (a prospective employer usually has no `Company` yet),
// so this is the one demo-request route that must stay reachable without one.
@Controller('public/demo-requests')
export class PublicDemoRequestsController {
  constructor(private readonly demoRequests: DemoRequestsService) {}

  // Unauthenticated and it creates a record someone reads, so it is the
  // obvious thing to flood. Rate-limited at the mail tier, since that is the
  // cost of abusing it.
  @Post()
  @ThrottleMail()
  create(@Body() dto: CreateDemoRequestDto) {
    return this.demoRequests.create(dto);
  }
}
