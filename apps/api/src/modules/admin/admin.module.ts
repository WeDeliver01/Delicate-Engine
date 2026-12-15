import { Module } from "@nestjs/common";
import { AdminController } from "./admin.controller.js";
import { AdminSettingsController } from "./settings.controller.js";
import { AdminIntegrationsController } from "./integrations.controller.js";
import { WalletModule } from "../wallet/wallet.module.js";
import { NotificationModule } from "../notifications/notification.module.js";
import { GeoModule } from "../../infra/geo/geo.module.js";
import { BookingModule } from "../bookings/booking.module.js";
import { BillingModule } from "../billing/billing.module.js";
import { PaymentsModule } from "../payments/payments.module.js";
import { FleetModule } from "../fleet/fleet.module.js";
import { AdminSearchController } from "./search.controller.js";

/**
 * Cross-cutting admin surfaces: settings, the one place that says what is switched on, and the
 * console's search box, which asks the bookings and fleet modules rather than their tables.
 */
@Module({
  imports: [
    WalletModule,
    NotificationModule,
    GeoModule,
    BookingModule,
    FleetModule,
    BillingModule,
    PaymentsModule,
  ],
  controllers: [
    AdminController,
    AdminSettingsController,
    AdminIntegrationsController,
    AdminSearchController,
  ],
})
export class AdminModule {}
