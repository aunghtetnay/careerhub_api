import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { ScheduleModule } from '@nestjs/schedule';
import { createObserveModule } from '@nestjs/observe';
import { AppController } from './app.controller.js';
import { FriendlyThrottlerGuard } from './common/friendly-throttler.guard.js';
import { AiModule } from './ai/ai.module.js';
import { AppService } from './app.service.js';
import { AuthModule } from './auth/auth.module.js';
import { CandidatesModule } from './candidates/candidates.module.js';
import { CompaniesModule } from './companies/companies.module.js';
import { DemoRequestsModule } from './demo-requests/demo-requests.module.js';
import { HiresModule } from './hires/hires.module.js';
import { InterviewsModule } from './interviews/interviews.module.js';
import { JobsModule } from './jobs/jobs.module.js';
import { MailModule } from './mail/mail.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { OffersModule } from './offers/offers.module.js';
import { PipelineStagesModule } from './pipeline-stages/pipeline-stages.module.js';
import { AnalyticsModule } from './analytics/analytics.module.js';
import { MembershipModule } from './membership/membership.module.js';
import { PortalModule } from './portal/portal.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { StorageModule } from './storage/storage.module.js';
import { UsersModule } from './users/users.module.js';
import { THROTTLE_DEFAULT } from './common/throttle.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

// Credentials come from the environment, never from literals in here. When
// either is blank — the normal case in dev — the module is left out entirely
// rather than registered with placeholders, which is what made the agent POST
// telemetry and log `Telemetry rejected (401)` once every run.
const observeAppKey = process.env.OBSERVE_APP_KEY;
const observeAppSecret = process.env.OBSERVE_APP_SECRET;

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    // Background jobs. Today just the membership expiry notices — and
    // deliberately only notices and housekeeping: access is derived from
    // the expiry date on every request, so nothing a cron does or fails to
    // do can grant or withhold it.
    ScheduleModule.forRoot(),
    // In-memory counters, which is the honest limit of this: they are
    // per-process, so two API containers behind a load balancer each allow
    // the full quota. Correct for the single container this runs on, and the
    // step up is a Redis storage adapter, not a rewrite.
    ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ...THROTTLE_DEFAULT }],
      // Read per request, not once at boot, so the e2e suite can switch it
      // on for the one spec that tests it and leave it off for the rest.
      // Without this every spec would trip the 5-per-minute login limit
      // within seconds and the suite would test throttling by accident,
      // everywhere, instead of deliberately, once.
      skipIf: () => process.env.RATE_LIMIT_DISABLED === 'true',
    }),
    // Distributed tracing, auto-correlated logs, request/job metrics, error
    // telemetry, alarms, and more — out of the box. Sign up at https://observe.nestjs.com
    // then set OBSERVE_APP_KEY / OBSERVE_APP_SECRET to switch it on.
    ...(observeAppKey && observeAppSecret
      ? [
          ObserveModule.forRoot({
            appKey: observeAppKey,
            appSecret: observeAppSecret,
            serviceId: 'api',
          }),
        ]
      : []),
    PrismaModule,
    AiModule,
    MailModule,
    NotificationsModule,
    StorageModule,
    UsersModule,
    AuthModule,
    JobsModule,
    CompaniesModule,
    CandidatesModule,
    InterviewsModule,
    OffersModule,
    HiresModule,
    PipelineStagesModule,
    AnalyticsModule,
    MembershipModule,
    PortalModule,
    DemoRequestsModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    // Global, so a route added later is limited by default rather than by
    // someone remembering to decorate it.
    { provide: APP_GUARD, useClass: FriendlyThrottlerGuard },
  ],
})
export class AppModule {}
