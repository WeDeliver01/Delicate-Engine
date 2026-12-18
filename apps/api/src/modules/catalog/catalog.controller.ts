import { Controller, Get, Inject, Patch, Post, Put } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import {
  EstimateRequest,
  GeocodeRequest,
  QuoteRequest,
  RenameQuoteRequest,
  UpsertPackageCategoryRequest,
  UpsertPackageTypeRequest,
  UpsertServiceLevelRequest,
  Uuid,
  type SiteStatus,
} from "@delicate/contracts";
import { ActiveAccountId, PlatformRoles, Public, RequireAccount } from "../../auth/decorators.js";
import { Body, Params, Query } from "../../common/zod.js";
import { GEO_PROVIDER, type GeoProvider } from "../../infra/geo/geo.provider.js";
import { SettingsService } from "../../infra/settings.service.js";
import { CatalogService } from "./catalog.service.js";
import { QuoteService } from "./quote.service.js";

/** Public: what the marketing site and the booking form need before sign-in. */
@ApiTags("catalog")
@Controller("v1/public")
export class PublicCatalogController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly quotesSvc: QuoteService,
    private readonly settings: SettingsService,
    @Inject(GEO_PROVIDER) private readonly geo: GeoProvider,
  ) {}

  /**
   * Who the carrier is, for the letterheads on quotes and waybills. Public because it is the
   * same information already printed on every document we hand out, and the bank details are
   * stripped: those belong on a document the customer can pay against, not a general lookup.
   */
  @Public()
  @Get("company")
  async company() {
    const { bank: _bank, ...profile } = await this.settings.get("company.tax_profile");
    return profile;
  }

  /**
   * The full profile, bank account included, for the one public document that is meant to be
   * paid against: a downloadable estimate, before the customer has ever signed in. Separate
   * from `company()` above so that endpoint's stripped shape is never put at risk by a change
   * made here.
   */
  @Public()
  @Get("quote-letterhead")
  quoteLetterhead() {
    return this.settings.get("company.tax_profile");
  }

  /**
   * Whether we are taking bookings and what is being announced, for the bar every page carries.
   * Its own endpoint because the site frame asks on every page and should not pull the whole
   * catalog to do it.
   */
  @Public()
  @Get("site-status")
  async siteStatus(): Promise<SiteStatus> {
    const [intake, site] = await Promise.all([
      this.settings.get("booking.intake"),
      this.settings.get("site.message"),
    ]);
    return { bookingsOpen: intake.open, message: site.visible ? site.message : null };
  }

  @Public()
  @Get("catalog")
  catalogList() {
    return this.catalog.publicCatalog();
  }

  @Public()
  @Get("geocode")
  geocode(@Query(GeocodeRequest) q: z.infer<typeof GeocodeRequest>) {
    return this.geo.geocode(q.query, 5);
  }

  /** Unsaved estimate on the default rate card (the website's quick quote). */
  @Public()
  @Post("estimate")
  estimate(@Body(EstimateRequest) body: EstimateRequest) {
    return this.quotesSvc.estimate(body);
  }
}

/** Account-scoped quotes: priced on the account's rate card, persisted, bookable. */
@ApiTags("quotes")
@ApiBearerAuth()
@Controller("v1/account/quotes")
@RequireAccount()
export class QuotesController {
  constructor(
    private readonly quotesSvc: QuoteService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * The carrier's full profile, bank details included — for a quote document the customer
   * downloads and may pay against. Signed-in only: the public `company` endpoint strips the
   * bank precisely because it has no sign-in to gate who sees it.
   */
  @Get("company")
  company() {
    return this.settings.get("company.tax_profile");
  }

  @Post()
  create(@ActiveAccountId() accountId: string, @Body(QuoteRequest) body: QuoteRequest) {
    return this.quotesSvc.create(accountId, body);
  }

  @Get()
  list(@ActiveAccountId() accountId: string) {
    return this.quotesSvc.list(accountId);
  }

  @Get(":id")
  get(@ActiveAccountId() accountId: string, @Params(z.object({ id: Uuid })) p: { id: string }) {
    return this.quotesSvc.get(p.id, accountId);
  }

  @Patch(":id")
  rename(
    @ActiveAccountId() accountId: string,
    @Params(z.object({ id: Uuid })) p: { id: string },
    @Body(RenameQuoteRequest) body: RenameQuoteRequest,
  ) {
    return this.quotesSvc.rename(p.id, accountId, body.label);
  }

  @Post(":id/reprice")
  reprice(@ActiveAccountId() accountId: string, @Params(z.object({ id: Uuid })) p: { id: string }) {
    return this.quotesSvc.reprice(p.id, accountId);
  }
}

const IdParam = z.object({ id: Uuid });

/**
 * What can be booked: service levels and the packaging list. The rate cards themselves moved
 * to `v1/admin/rates`, which is super admin only — what a customer is charged is a
 * commercial commitment, and this controller is also read by finance.
 */
@ApiTags("admin")
@ApiBearerAuth()
@Controller("v1/admin/catalog")
@PlatformRoles("super_admin", "finance")
export class AdminCatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get("service-levels")
  serviceLevels() {
    return this.catalog.listServiceLevels();
  }
  @Post("service-levels")
  createServiceLevel(@Body(UpsertServiceLevelRequest) body: UpsertServiceLevelRequest) {
    return this.catalog.upsertServiceLevel(null, body);
  }
  @Put("service-levels/:id")
  updateServiceLevel(
    @Params(IdParam) p: { id: string },
    @Body(UpsertServiceLevelRequest) body: UpsertServiceLevelRequest,
  ) {
    return this.catalog.upsertServiceLevel(p.id, body);
  }

  @Get("package-categories")
  packageCategories() {
    return this.catalog.listPackageCategories();
  }
  @Post("package-categories")
  createPackageCategory(@Body(UpsertPackageCategoryRequest) body: UpsertPackageCategoryRequest) {
    return this.catalog.upsertPackageCategory(null, body);
  }
  @Put("package-categories/:id")
  updatePackageCategory(
    @Params(IdParam) p: { id: string },
    @Body(UpsertPackageCategoryRequest) body: UpsertPackageCategoryRequest,
  ) {
    return this.catalog.upsertPackageCategory(p.id, body);
  }

  @Get("package-types")
  packageTypes() {
    return this.catalog.listPackageTypes();
  }
  @Post("package-types")
  createPackageType(@Body(UpsertPackageTypeRequest) body: UpsertPackageTypeRequest) {
    return this.catalog.upsertPackageType(null, body);
  }
  @Put("package-types/:id")
  updatePackageType(
    @Params(IdParam) p: { id: string },
    @Body(UpsertPackageTypeRequest) body: UpsertPackageTypeRequest,
  ) {
    return this.catalog.upsertPackageType(p.id, body);
  }
}
