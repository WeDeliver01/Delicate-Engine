import { z } from "zod";

/**
 * Every environment variable the API/worker reads, validated once at boot. A missing or
 * malformed value fails fast with a readable message instead of surfacing as a runtime bug.
 */
const EnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),

    DATABASE_URL: z.string().url(),

    API_PORT: z.coerce.number().int().positive().default(8080),
    API_PUBLIC_URL: z.string().url().default("http://localhost:8080"),
    WEB_PUBLIC_URL: z.string().url().default("http://localhost:3000"),
    CORS_ORIGINS: z
      .string()
      .default("http://localhost:3000")
      .transform((s) =>
        s
          .split(",")
          .map((o) => o.trim())
          .filter(Boolean),
      ),

    SUPABASE_URL: z.string().url().optional(),
    SUPABASE_JWT_SECRET: z.string().min(1).optional(),
    SUPABASE_SERVICE_ROLE_KEY: z.string().min(1).optional(),
    /** Dev-only: lets `dev:token` mint local JWTs without a Supabase project. */
    AUTH_DEV_SECRET: z.string().min(32).optional(),

    /** Google Maps Platform (Places API New + Routes API). Unset = free fallback provider. */
    /**
     * Addresses and road distance: Geoapify first, LocationIQ behind it. Neither set means
     * straight-line distance with a road factor, which prices but is approximate.
     */
    GEOAPIFY_API_KEY: z.string().min(10).optional(),
    LOCATIONIQ_API_KEY: z.string().min(10).optional(),

    /** Manual EFT bank details shown to customers (provider is disabled until set). */
    EFT_ACCOUNT_NAME: z.string().optional(),
    EFT_BANK_NAME: z.string().optional(),
    EFT_ACCOUNT_NUMBER: z.string().optional(),
    EFT_BRANCH_CODE: z.string().optional(),

    /** PayFast (payfast.io). All three required to enable; sandbox flag for testing. */
    PAYFAST_MERCHANT_ID: z.string().optional(),
    PAYFAST_MERCHANT_KEY: z.string().optional(),
    PAYFAST_PASSPHRASE: z.string().optional(),
    PAYFAST_SANDBOX: z
      .string()
      .optional()
      .transform((v) => v === "1" || v === "true"),
    /** Tests only: skip the server-to-server validate call. Never set in production. */
    PAYFAST_SKIP_VALIDATE: z
      .string()
      .optional()
      .transform((v) => v === "1" || v === "true"),

    /** Yoco online checkout. Both required: the wallet is credited only from a verified webhook. */
    YOCO_SECRET_KEY: z.string().min(10).optional(),
    YOCO_WEBHOOK_SECRET: z.string().min(10).optional(),

    /**
     * Bob Pay. All three required: the token takes the payment, and the account code and
     * passphrase are what prove the notification about it is genuine. A token on its own could
     * collect money it could not then verify.
     */
    BOBPAY_API_TOKEN: z.string().min(10).optional(),
    BOBPAY_ACCOUNT_CODE: z.string().min(1).optional(),
    BOBPAY_PASSPHRASE: z.string().min(1).optional(),
    BOBPAY_SANDBOX: z
      .string()
      .optional()
      .transform((v) => v === "1" || v === "true"),
    /** Tests only: skip the server-to-server validate call. Never set in production. */
    BOBPAY_SKIP_VALIDATE: z
      .string()
      .optional()
      .transform((v) => v === "1" || v === "true"),

    /** Outbound email over SMTP. Unset = email is recorded and suppressed, never sent. */
    SMTP_HOST: z.string().min(1).optional(),
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    SMTP_USER: z.string().optional(),
    SMTP_PASSWORD: z.string().optional(),
    SMTP_FROM: z.string().email().optional(),

    /**
     * Twilio, for SMS and WhatsApp. Unset = those messages are recorded and suppressed.
     *
     * The auth token is a secret and stays in the environment: an API key typed into a web
     * form ends up in a database backup. The two "from" numbers are separate because Twilio
     * treats them as different senders — WhatsApp addresses are prefixed `whatsapp:` and a
     * WhatsApp sender cannot send SMS.
     */
    TWILIO_ACCOUNT_SID: z.string().startsWith("AC").optional(),
    TWILIO_AUTH_TOKEN: z.string().min(8).optional(),
    /** E.164, e.g. +27600000000. */
    TWILIO_SMS_FROM: z.string().optional(),
    /** E.164 of the WhatsApp sender, without the `whatsapp:` prefix. */
    TWILIO_WHATSAPP_FROM: z.string().optional(),
    /**
     * Messaging Service SID, used in place of a from number when set. Twilio recommends it for
     * WhatsApp because template approval and sender rotation hang off the service.
     */
    TWILIO_MESSAGING_SERVICE_SID: z.string().startsWith("MG").optional(),

    /**
     * MindMyBusiness: bookings sent to the books as orders. Both required; unset = nothing is
     * sent. Set them on the stack real customers book on and nowhere else, because a test booking
     * sent there is a false entry in real accounts.
     */
    MMB_ORDERS_URL: z.string().url().startsWith("https://").optional(),
    MMB_PUSH_KEY: z.string().startsWith("mmb_").optional(),

    /** Worker tuning */
    OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(1000),
    OUTBOX_BATCH_SIZE: z.coerce.number().int().positive().default(25),
    WORKER_ID: z.string().default(() => `worker-${process.pid}`),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === "production") {
      if (!env.SUPABASE_URL) {
        ctx.addIssue({ code: "custom", path: ["SUPABASE_URL"], message: "required in production" });
      }
      if (env.PAYFAST_SKIP_VALIDATE) {
        ctx.addIssue({
          code: "custom",
          path: ["PAYFAST_SKIP_VALIDATE"],
          message: "must not be set in production",
        });
      }
      if (env.AUTH_DEV_SECRET) {
        ctx.addIssue({
          code: "custom",
          path: ["AUTH_DEV_SECRET"],
          message: "must not be set in production",
        });
      }
    } else if (!env.SUPABASE_URL && !env.AUTH_DEV_SECRET) {
      ctx.addIssue({
        code: "custom",
        path: ["AUTH_DEV_SECRET"],
        message: "set SUPABASE_URL or AUTH_DEV_SECRET so tokens can be verified",
      });
    }
  });

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // `KEY=` in a .env file means "not set", not "empty string".
  const cleaned = Object.fromEntries(
    Object.entries(source).filter(([, v]) => v !== undefined && v.trim() !== ""),
  );
  const parsed = EnvSchema.safeParse(cleaned);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid environment:\n${lines.join("\n")}`);
  }
  return parsed.data;
}

export const ENV = Symbol("ENV");
