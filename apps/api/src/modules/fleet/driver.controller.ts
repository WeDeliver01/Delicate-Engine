import { Controller, Delete, Get, HttpCode, Post, Res, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { z } from "zod";
import {
  ClockShiftRequest,
  CollectRequest,
  DeliverRequest,
  DriverNotifyRequest,
  DriverStatusRequest,
  FailRequest,
  FuelLogRequest,
  LocationPing,
  OdometerReadingRequest,
  RegisterDeviceRequest,
  Uuid,
  type Driver,
} from "@delicate/contracts";
import { Body, Params } from "../../common/zod.js";
import { PlatformRoles } from "../../auth/decorators.js";
import { FleetService } from "./fleet.service.js";
import { CurrentDriver, DriverGuard } from "./driver.guard.js";
import { DispatchService } from "../dispatch/dispatch.service.js";
import { DriverNotifyService } from "./driver-notify.service.js";
import { LedgerService } from "../ledger/ledger.service.js";

/** What the driver app talks to, on the web (`/driver`) and native. */
@ApiTags("driver")
@ApiBearerAuth()
@Controller("v1/driver")
@UseGuards(DriverGuard)
export class DriverController {
  constructor(
    private readonly fleet: FleetService,
    private readonly dispatch: DispatchService,
    private readonly ledger: LedgerService,
    private readonly notifier: DriverNotifyService,
  ) {}

  @Get("me")
  async me(@CurrentDriver() d: Driver) {
    const [earnings, fuel] = await Promise.all([
      this.ledger.balance("DRIVER_EARNINGS_PAYABLE", "driver", d.id),
      this.ledger.balance("FUEL_PAYABLE", "driver", d.id),
    ]);
    // payables are credit-normal (negative); show what the driver is owed as positive numbers
    return { driver: d, owedEarningsCents: -earnings, owedFuelCents: -fuel };
  }

  @Get("day")
  day(@CurrentDriver() d: Driver) {
    return this.dispatch.day(d);
  }

  /**
   * The phone this driver carries, so a new job can wake it.
   *
   * Posted on every launch and sign-in; the engine keeps one row per token and refreshes it.
   * Deleting it is what sign-out does, so a phone handed to someone else stops buzzing about
   * the previous driver's work.
   */
  @Post("device")
  registerDevice(
    @CurrentDriver() d: Driver,
    @Body(RegisterDeviceRequest) body: RegisterDeviceRequest,
  ) {
    return this.fleet.registerDevice(d, body);
  }

  @Delete("device")
  @HttpCode(204)
  async forgetDevice(
    @CurrentDriver() d: Driver,
    @Body(z.object({ expoPushToken: z.string().min(10).max(200) })) body: { expoPushToken: string },
  ) {
    await this.fleet.forgetDevice(d, body.expoPushToken);
  }

  /**
   * Clocking on and off. One press, nothing to fill in, and both idempotent — a driver on a
   * patchy signal who taps twice gets the same answer rather than a second shift.
   *
   * Null back means dispatch has not rostered them today, which the app says plainly instead
   * of leaving a button that looks as though it did nothing.
   */
  @Post("shift/start")
  openShift(@CurrentDriver() d: Driver, @Body(ClockShiftRequest) body: ClockShiftRequest) {
    return this.fleet.openShift(d, body);
  }

  @Post("shift/end")
  closeShift(@CurrentDriver() d: Driver, @Body(ClockShiftRequest) body: ClockShiftRequest) {
    return this.fleet.closeShift(d, body);
  }

  /** Optional, and not a precondition for anything. Log one, log several, or log none. */
  @Post("odometer")
  recordOdometer(
    @CurrentDriver() d: Driver,
    @Body(OdometerReadingRequest) body: OdometerReadingRequest,
  ) {
    return this.fleet.recordOdometer(d, body);
  }

  @Post("location")
  @HttpCode(202)
  async location(
    @CurrentDriver() d: Driver,
    @Body(z.object({ pings: z.array(LocationPing).min(1).max(200) }))
    body: { pings: z.infer<typeof LocationPing>[] },
  ) {
    await this.fleet.ping(d, body.pings);
    return { accepted: body.pings.length };
  }

  @Post("collect")
  collect(@CurrentDriver() d: Driver, @Body(CollectRequest) body: z.infer<typeof CollectRequest>) {
    return this.dispatch.collect(d, body.bookingId, body.location, body.note);
  }

  /** Move a shipment along: on its way, held up, out for delivery. */
  @Post("status")
  setStatus(@CurrentDriver() d: Driver, @Body(DriverStatusRequest) body: DriverStatusRequest) {
    return this.dispatch.setStatus(d, body);
  }

  /**
   * Tell the collection contact or the recipient where the driver is.
   *
   * The answer says who is going to deliver the message: the engine, or the driver's own phone
   * when no SMS provider is configured. The app reads that rather than assuming it was sent.
   */
  @Post("notify")
  notify(@CurrentDriver() d: Driver, @Body(DriverNotifyRequest) body: DriverNotifyRequest) {
    return this.notifier.notify(d, body);
  }

  @Post("deliver")
  deliver(@CurrentDriver() d: Driver, @Body(DeliverRequest) body: DeliverRequest) {
    return this.dispatch.deliver(d, body);
  }

  @Post("fail")
  fail(@CurrentDriver() d: Driver, @Body(FailRequest) body: FailRequest) {
    return this.dispatch.fail(d, body);
  }

  @Post("fuel")
  fuel(@CurrentDriver() d: Driver, @Body(FuelLogRequest) body: FuelLogRequest) {
    return this.fleet.logFuel(d, body);
  }

  @Get("fuel")
  fuelLogs(@CurrentDriver() d: Driver) {
    return this.fleet.fuelLogs(d.id, 50);
  }
}

/** Evidence files (POD photos/signatures, receipts). Staff only. */
@ApiTags("admin")
@ApiBearerAuth()
@Controller("v1/admin/files")
@PlatformRoles("super_admin", "dispatcher", "finance")
export class FilesController {
  constructor(private readonly fleet: FleetService) {}

  @Get(":id")
  async file(@Params(z.object({ id: Uuid })) p: { id: string }, @Res() res: Response) {
    const f = await this.fleet.getFile(p.id);
    res.setHeader("content-type", f.mime);
    res.setHeader("cache-control", "private, max-age=3600");
    res.send(f.bytes);
  }
}
