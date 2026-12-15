import { Controller, Get } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { desc, eq, ilike, or } from "drizzle-orm";
import { AdminSearchQuery, ShipmentFilterQuery, type AdminSearchResult } from "@delicate/contracts";
import { accounts, organizations } from "@delicate/db";
import { CurrentPrincipal, PlatformRoles } from "../../auth/decorators.js";
import type { Principal } from "../../auth/principal.js";
import { escapeLike } from "../../common/like.js";
import { Query } from "../../common/zod.js";
import { DbService } from "../../infra/db.module.js";
import { ShipmentQueryService } from "../bookings/shipment-query.service.js";
import { FleetService } from "../fleet/fleet.service.js";
import { InvoiceService } from "../billing/invoice.service.js";
import { PaymentsService } from "../payments/payments.service.js";
import { TopUpService } from "../wallet/topup.service.js";

/** A handful of each kind: enough to pick from, few enough to read without scrolling. */
const PER_KIND = 5;

/**
 * One search box for the whole console.
 *
 * Each kind of record is answered by the module that owns it (the shipment search the list
 * page uses, the bookings module's reference lookup, the fleet's roster), so the box finds
 * exactly what those pages would and nothing they would not. The roster is left out for
 * finance, who cannot open the drivers page either, and the money records (invoices, top-ups,
 * payouts) are left out for dispatch, who cannot open the finance pages.
 */
@ApiTags("admin")
@ApiBearerAuth()
@Controller("v1/admin/search")
@PlatformRoles("super_admin", "finance", "dispatcher")
export class AdminSearchController {
  constructor(
    private readonly dbs: DbService,
    private readonly shipments: ShipmentQueryService,
    private readonly fleet: FleetService,
    private readonly invoices: InvoiceService,
    private readonly topUps: TopUpService,
    private readonly payments: PaymentsService,
  ) {}

  @Get()
  async search(
    @CurrentPrincipal() p: Principal,
    @Query(AdminSearchQuery) q: AdminSearchQuery,
  ): Promise<AdminSearchResult> {
    const term = q.q;
    const like = `%${escapeLike(term)}%`;
    const role = p.user?.platformRole;
    const seesRoster = role === "super_admin" || role === "dispatcher";
    const seesMoney = role === "super_admin" || role === "finance";

    const [shipmentPage, bookingRows, accountRows, driverRows] = await Promise.all([
      this.shipments.list(
        null,
        ShipmentFilterQuery.parse({ search: term, limit: PER_KIND, sort: "newest" }),
      ),
      this.shipments.findBookings(term, PER_KIND),
      this.dbs.db
        .select({
          id: accounts.id,
          name: accounts.name,
          code: accounts.code,
          organizationName: organizations.name,
        })
        .from(accounts)
        .leftJoin(organizations, eq(organizations.id, accounts.organizationId))
        .where(
          or(
            ilike(accounts.name, like),
            ilike(accounts.code, like),
            ilike(organizations.name, like),
          ),
        )
        .orderBy(desc(accounts.createdAt))
        .limit(PER_KIND),
      seesRoster ? this.findDrivers(term) : Promise.resolve([]),
    ]);
    const [invoiceRows, topUpRows, payoutRows] = seesMoney
      ? await Promise.all([
          this.invoices.findByNumber(term, PER_KIND),
          this.topUps.findByReference(term, PER_KIND),
          this.payments.findByReference(term, PER_KIND),
        ])
      : [[], [], []];

    return {
      q: term,
      shipments: shipmentPage.items.map((s) => ({
        id: s.id,
        waybill: s.waybill,
        status: s.status,
        accountName: s.accountName,
        recipient: s.recipient.name ?? null,
        destination: s.deliveryAddress.formatted,
      })),
      bookings: bookingRows,
      accounts: accountRows,
      drivers: driverRows,
      invoices: invoiceRows,
      topUps: topUpRows,
      payouts: payoutRows,
    };
  }

  /** The roster is short, so it is matched here rather than given a query of its own. */
  private async findDrivers(term: string) {
    const needle = term.toLowerCase();
    const digits = term.replace(/\D/g, "");
    const [roster, vehicles] = await Promise.all([
      this.fleet.listDrivers(),
      this.fleet.listVehicles(),
    ]);
    const reg = new Map(vehicles.map((v) => [v.id, v.registration]));
    return roster
      .filter(
        (d) =>
          d.fullName.toLowerCase().includes(needle) ||
          d.email.toLowerCase().includes(needle) ||
          (digits.length >= 3 && d.phone.replace(/\D/g, "").includes(digits)),
      )
      .slice(0, PER_KIND)
      .map((d) => ({
        id: d.id,
        name: d.fullName,
        phone: d.phone,
        vehicleRegistration: d.vehicleId ? (reg.get(d.vehicleId) ?? null) : null,
      }));
  }
}
