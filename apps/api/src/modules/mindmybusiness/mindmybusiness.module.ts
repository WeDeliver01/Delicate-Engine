import { Module, type OnModuleInit } from "@nestjs/common";
import { EventHandlerRegistry } from "../../worker/event-handlers.js";
import { MindMyBusinessService } from "./mindmybusiness.service.js";

/**
 * Keeps MindMyBusiness told about bookings: when one is made, paid, refunded or cancelled.
 *
 * Imported last in the root module. Handlers for an event run in registration order and a throw
 * stops the ones behind it, so being last means an outage over there can hold up nothing here.
 */
@Module({
  providers: [MindMyBusinessService],
  exports: [MindMyBusinessService],
})
export class MindMyBusinessModule implements OnModuleInit {
  constructor(
    private readonly registry: EventHandlerRegistry,
    private readonly mmb: MindMyBusinessService,
  ) {}

  onModuleInit(): void {
    for (const type of ["booking.confirmed", "booking.charged", "booking.cancelled"] as const) {
      this.registry.register(type, (e) =>
        this.mmb.push([e.payload.bookingId], new Date(e.occurredAt)),
      );
    }
    /*
      A failed drop that was our fault is given back. Ordinary true-ups only move our costs.
      One that failed before the booking was charged settles straight away (`settlement.posted`),
      and if that was the last drop there is no `booking.charged` to follow.
    */
    for (const type of ["settlement.trued_up", "settlement.posted"] as const) {
      this.registry.register(type, async (e) => {
        if (e.payload.revenueCents > 0) return;
        await this.mmb.push([e.payload.bookingId], new Date(e.occurredAt));
      });
    }
    this.registry.register("invoice.paid", (e) =>
      this.mmb.push(e.payload.bookingIds, new Date(e.occurredAt)),
    );
  }
}
