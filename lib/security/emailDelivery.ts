import crypto from "node:crypto";

export type SecurityEmailPurpose = "EMAIL_VERIFY" | "PASSWORD_RESET" | "ORG_INVITE";

export interface OutboundSecurityEmail {
  to: string;
  purpose: SecurityEmailPurpose;
  subject: string;
  actionUrl: string;
  expiresAtIso: string;
  organizationName?: string;
  role?: string;
}

export interface EmailDeliveryResult {
  delivered: boolean;
  provider: "RESEND" | "WEBHOOK_RELAY" | "TEST_TRANSPORT" | "UNCONFIGURED";
  messageId?: string;
  error?: string;
}

export type SecurityEmailTransport = (
  email: OutboundSecurityEmail
) => Promise<EmailDeliveryResult>;

export class EmailDeliveryUnavailableError extends Error {
  readonly code = "EMAIL_DELIVERY_UNAVAILABLE";
  readonly status = 503;

  constructor(
    message = "Transactional email delivery is not configured or unavailable on this server."
  ) {
    super(message);
    this.name = "EmailDeliveryUnavailableError";
  }
}

let customTestTransport: SecurityEmailTransport | null = null;

/**
 * Registers an in-memory email transport strictly for automated non-production unit/integration tests.
 */
export function registerTestEmailTransport(transport: SecurityEmailTransport | null): void {
  if (process.env.NODE_ENV === "production" && transport !== null) {
    throw new Error("registerTestEmailTransport cannot be registered in NODE_ENV=production.");
  }
  customTestTransport = transport;
}

export function resolveAppBaseUrl(requestOrigin?: string): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured.replace(/\/+$/, "");
  }
  if (requestOrigin && /^https?:\/\//i.test(requestOrigin)) {
    return requestOrigin.replace(/\/+$/, "");
  }
  return "http://localhost:3000";
}

function buildHtmlBody(email: OutboundSecurityEmail): string {
  const orgLine = email.organizationName
    ? `<p>Organization: <strong>${email.organizationName.replace(/[<>&"]/g, "")}</strong> (${(email.role || "VIEWER").replace(/[<>&"]/g, "")})</p>`
    : "";
  return [
    `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:0 auto;color:#0f172a;">`,
    `<h2>JALNETRA Security Notice</h2>`,
    orgLine,
    `<p>Use the one-time link below before <strong>${email.expiresAtIso}</strong>:</p>`,
    `<p><a href="${email.actionUrl}" style="display:inline-block;padding:10px 16px;background:#0284c7;color:#fff;text-decoration:none;border-radius:6px;">Continue Verification</a></p>`,
    `<p style="font-size:12px;color:#475569;">If you did not initiate this request, you may safely ignore this message.</p>`,
    `</div>`,
  ].join("");
}

/**
 * Dispatches verification, password recovery, or organization invitation emails.
 * Never logs raw tokens to console/stdout and fails closed when no real/configured transport is available.
 */
export async function sendSecurityEmail(
  email: OutboundSecurityEmail
): Promise<EmailDeliveryResult> {
  if (customTestTransport && process.env.NODE_ENV !== "production") {
    return customTestTransport(email);
  }

  const webhookUrl = process.env.JALNETRA_EMAIL_WEBHOOK_URL?.trim();
  if (webhookUrl) {
    const webhookSecret = process.env.JALNETRA_EMAIL_WEBHOOK_SECRET?.trim() ?? "";
    const payload = JSON.stringify({
      to: email.to,
      purpose: email.purpose,
      subject: email.subject,
      actionUrl: email.actionUrl,
      expiresAtIso: email.expiresAtIso,
      organizationName: email.organizationName ?? null,
      role: email.role ?? null,
    });
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (webhookSecret) {
      headers["x-jalnetra-email-sig"] = crypto
        .createHmac("sha256", webhookSecret)
        .update(payload)
        .digest("hex");
    }

    let res: Response;
    try {
      res = await fetch(webhookUrl, {
        method: "POST",
        headers,
        body: payload,
      });
    } catch (err) {
      throw new EmailDeliveryUnavailableError(
        `Email relay request failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }

    if (!res.ok) {
      throw new EmailDeliveryUnavailableError(
        `Email relay rejected delivery with HTTP ${res.status}.`
      );
    }

    let messageId: string | undefined;
    try {
      const json = (await res.json()) as { id?: string; messageId?: string };
      messageId = json.id || json.messageId;
    } catch {
      // Optional JSON response
    }
    return { delivered: true, provider: "WEBHOOK_RELAY", messageId };
  }

  const resendApiKey = process.env.RESEND_API_KEY?.trim();
  const fromEmail = process.env.JALNETRA_EMAIL_FROM?.trim();
  if (resendApiKey && fromEmail) {
    let res: Response;
    try {
      res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${resendApiKey}`,
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [email.to],
          subject: email.subject,
          html: buildHtmlBody(email),
        }),
      });
    } catch (err) {
      throw new EmailDeliveryUnavailableError(
        `Resend email delivery failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    if (!res.ok) {
      throw new EmailDeliveryUnavailableError(
        `Resend API rejected email delivery with HTTP ${res.status}.`
      );
    }
    const json = (await res.json()) as { id?: string };
    return { delivered: true, provider: "RESEND", messageId: json.id };
  }

  throw new EmailDeliveryUnavailableError(
    "No transactional email provider configured (set RESEND_API_KEY + JALNETRA_EMAIL_FROM or JALNETRA_EMAIL_WEBHOOK_URL)."
  );
}
