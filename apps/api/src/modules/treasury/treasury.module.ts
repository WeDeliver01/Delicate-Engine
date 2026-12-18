import { Module, type OnModuleInit } from "@nestjs/common";
import { PinoLogger } from "nestjs-pino";
import { DbService } from "../../infra/db.module.js";
import { EventHandlerRegistry } from "../../worker/event-handlers.js";
import { AdminTreasuryController } from "./treasury.controller.js";
import { TreasuryService } from "./treasury.service.js";
import { FleetModule } from "../fleet/fleet.module.js";
import { SettlementService } from "../dispatch/settlement.service.js";

/**
 * Treasury consumes settlements. It deliberately sits behind the outbox rather than inside
 * `SettlementService`: earmarking margin must never be able to fail a delivery, and a replay is
 * harmless because earmarks that already match the settlement are left alone.
 */
@Module({
  imports: [FleetModule],
  controllers: [AdminTreasuryController],
  providers: [TreasuryService],
  exports: [TreasuryService],
})
export class TreasuryModule implements OnModuleInit {
  constructor(
    private readonly registry: EventHandlerRegistry,
    private readonly treasury: TreasuryService,
    private readonly settlement: SettlementService,
    private readonly dbs: DbService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(TreasuryModule.name);
  }

  onModuleInit(): void {
    /*
      Three things change what a delivery is worth: it is paid for, it is driven (with its real
      kilometres, or refunded because we damaged it), or it is cancelled.

      Each one means the same thing here -- look at the settlement as it stands and make the
      earmarks match. The figure in the event is not used, because the outbox does not promise
      order: a correction can arrive before the posting it corrects.
    */
    const sync = async (shipmentId: string, occurredAt: string) => {
      const result = await this.dbs.transaction(async (tx) =>
        this.treasury.syncMargin(tx, {
          reference: `shipment:${shipmentId}`,
          shipmentId,
          marginCents: await this.settlement.currentMarginCents(tx, shipmentId),
          memo: `Settlement of shipment ${shipmentId}`,
          // Into the period it happened in, not the period we processed it.
          at: new Date(occurredAt),
        }),
      );
      this.logger.info(
        {
          reference: result.settlementRef,
          marginCents: result.marginCents,
          lines: result.lines.length,
        },
        "margin earmarked",
      );
    };
    this.registry.register("settlement.posted", (e) => sync(e.payload.shipmentId, e.occurredAt));
    this.registry.register("settlement.trued_up", (e) => sync(e.payload.shipmentId, e.occurredAt));
    this.registry.register("settlement.reversed", (e) => sync(e.payload.shipmentId, e.occurredAt));
  }
}
