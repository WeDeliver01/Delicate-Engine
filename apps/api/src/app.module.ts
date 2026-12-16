import { Module, type DynamicModule } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { LoggerModule } from "nestjs-pino";
import { randomUUID } from "node:crypto";
import { ConfigModule } from "./config/config.module.js";
import type { Env } from "./config/env.js";
import { InfraModule } from "./infra/infra.module.js";
import { AuthModule } from "./auth/auth.module.js";
import { GlobalExceptionFilter } from "./common/errors.js";
import { HealthController } from "./modules/health/health.controller.js";
import { IdentityModule } from "./modules/identity/identity.module.js";
import { AdminModule } from "./modules/admin/admin.module.js";
import { ServiceAccessModule } from "./modules/service-access/service-access.module.js";
import { CatalogModule } from "./modules/catalog/catalog.module.js";
import { RatesModule } from "./modules/rates/rates.module.js";
import { WalletModule } from "./modules/wallet/wallet.module.js";
import { SchedulingModule } from "./modules/scheduling/scheduling.module.js";
import { BookingModule } from "./modules/bookings/booking.module.js";
import { LedgerModule } from "./modules/ledger/ledger.module.js";
import { FleetModule } from "./modules/fleet/fleet.module.js";
import { OperationsModule } from "./modules/operations/operations.module.js";
import { TreasuryModule } from "./modules/treasury/treasury.module.js";
import { PaymentsModule } from "./modules/payments/payments.module.js";
import { BillingModule } from "./modules/billing/billing.module.js";
import { FinanceModule } from "./modules/finance/finance.module.js";
import { NotificationModule } from "./modules/notifications/notification.module.js";
import { AddressBookModule } from "./modules/address-book/address-book.module.js";
import { LoyaltyModule } from "./modules/loyalty/loyalty.module.js";
import { MembershipModule } from "./modules/membership/membership.module.js";
import { AnalyticsModule } from "./modules/analytics/analytics.module.js";
import { SystemEventsModule } from "./modules/system-events/system-events.module.js";
import { MindMyBusinessModule } from "./modules/mindmybusiness/mindmybusiness.module.js";
import { TelemetryModule } from "./modules/telemetry/telemetry.module.js";
import { WorkerModule } from "./worker/worker.module.js";

/**
 * Root module. `forRoot` builds the same graph for the HTTP server, the worker process and
 * the test harness; only the env overrides differ.
 */
@Module({})
export class AppModule {
  static forRoot(overrides: Partial<Env> = {}): DynamicModule {
    const env = { ...process.env, ...overrides } as Record<string, string | undefined>;
    const isProd = env["NODE_ENV"] === "production";
    const isTest = env["NODE_ENV"] === "test";
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(overrides),
        LoggerModule.forRoot({
          pinoHttp: {
            level: isTest ? "silent" : (env["LOG_LEVEL"] ?? "info"),
            genReqId: (req) => (req.headers["x-request-id"] as string | undefined) ?? randomUUID(),
            transport: isProd
              ? undefined
              : { target: "pino-pretty", options: { singleLine: true } },
            redact: ["req.headers.authorization", "req.headers.cookie"],
            autoLogging: { ignore: (req) => req.url === "/livez" || req.url === "/healthz" },
            serializers: {
              req: (req: { id: string; method: string; url: string }) => ({
                id: req.id,
                method: req.method,
                url: req.url?.split("?")[0],
              }),
            },
          },
        }),
        InfraModule,
        SystemEventsModule,
        AuthModule,
        WorkerModule,
        LedgerModule,
        IdentityModule,
        AdminModule,
        ServiceAccessModule,
        RatesModule,
        CatalogModule,
        WalletModule,
        SchedulingModule,
        BookingModule,
        FleetModule,
        OperationsModule,
        TreasuryModule,
        PaymentsModule,
        BillingModule,
        FinanceModule,
        NotificationModule,
        AddressBookModule,
        LoyaltyModule,
        MembershipModule,
        AnalyticsModule,
        TelemetryModule,
        // Last, so its handlers run after everyone else's: see the module.
        MindMyBusinessModule,
      ],
      controllers: [HealthController],
      providers: [{ provide: APP_FILTER, useClass: GlobalExceptionFilter }],
    };
  }
}
