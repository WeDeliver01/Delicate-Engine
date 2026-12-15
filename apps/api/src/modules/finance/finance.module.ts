import { Module } from "@nestjs/common";
import { TreasuryModule } from "../treasury/treasury.module.js";
import { PaymentsModule } from "../payments/payments.module.js";
import { BillingModule } from "../billing/billing.module.js";
import { AdminFinanceController } from "./finance.controller.js";
import { FinanceService } from "./finance.service.js";

/** The finance overview. Owns no tables: it reads the ledger, treasury, payments and billing. */
@Module({
  imports: [TreasuryModule, PaymentsModule, BillingModule],
  controllers: [AdminFinanceController],
  providers: [FinanceService],
})
export class FinanceModule {}
