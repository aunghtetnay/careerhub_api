import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { UsersModule } from '../users/users.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtAccessStrategy } from './strategies/jwt-access.strategy.js';

// Global (like `PrismaModule`) and re-exports `PassportModule` — every
// resource module's `JwtAuthGuard`/`UserTypeGuard`/`StaffRoleGuard` need
// `PassportModule`'s `AuthModuleOptions` provider to construct, and every
// resource module uses those guards, so this is cross-cutting infrastructure
// the same way Prisma is, not a per-feature concern to re-import each time.
@Global()
@Module({
  imports: [
    PassportModule.register({ defaultStrategy: 'jwt-access' }),
    JwtModule.register({}),
    UsersModule,
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtAccessStrategy],
  exports: [AuthService, PassportModule],
})
export class AuthModule {}
