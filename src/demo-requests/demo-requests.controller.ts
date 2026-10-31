import { Body, Controller, Get, Param, Patch, UseGuards } from '@nestjs/common';
import { RequireType } from '../auth/decorators/require-type.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { UserTypeGuard } from '../auth/guards/user-type.guard.js';
import { UpdateDemoRequestDto } from './dto/update-demo-request.dto.js';
import { DemoRequestsService } from './demo-requests.service.js';

// Every route here is `PLATFORM_OPERATOR`-only at the class level — unlike
// every other resource module, there's no `STAFF` audience for this data at
// all (a demo request usually predates the `Company` a `STAFF` session would
// even belong to).
@Controller('demo-requests')
@UseGuards(JwtAuthGuard, UserTypeGuard)
@RequireType('PLATFORM_OPERATOR')
export class DemoRequestsController {
  constructor(private readonly demoRequests: DemoRequestsService) {}

  @Get()
  list() {
    return this.demoRequests.list();
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateDemoRequestDto) {
    return this.demoRequests.update(id, dto);
  }
}
