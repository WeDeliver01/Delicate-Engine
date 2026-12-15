import { Controller, Get } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import type { FinanceOverview } from "@delicate/contracts";
import { PlatformRoles } from "../../auth/decorators.js";
import { FinanceService } from "./finance.service.js";

/** Read-only. Nothing under this route moves money; it reports what the ledger already says. */
@ApiTags("admin")
@ApiBearerAuth()
@Controller("v1/admin/finance")
@PlatformRoles("super_admin", "finance")
export class AdminFinanceController {
  constructor(private readonly finance: FinanceService) {}

  @Get("overview")
  overview(): Promise<FinanceOverview> {
    return this.finance.overview();
  }
}
