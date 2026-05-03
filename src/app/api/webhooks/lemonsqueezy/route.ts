import "server-only";
import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/db/db";
import { getUser } from "@/lib/db/user";
import { upsertSubscription } from "@/lib/db/subscription";

export const dynamic = "force-dynamic";

/**
 * Verifies a Lemon Squeezy webhook signature.
 *
 * Lemon Squeezy signs the raw request body with HMAC-SHA256 using the
 * webhook secret and sends the hex digest in the `X-Signature` header.
 * `crypto.timingSafeEqual` is used for comparison to prevent timing attacks.
 *
 * @param body      - Raw request body string
 * @param signature - Hex digest from the `X-Signature` header
 * @param secret    - `LEMONSQUEEZY_WEBHOOK_SECRET` environment variable value
 * @returns `true` if the signature is valid, `false` otherwise
 */
export function verifySignature(
  body: string,
  signature: string,
  secret: string
): boolean {
  try {
    const expected = crypto
      .createHmac("sha256", secret)
      .update(body)
      .digest("hex");

    const expectedBuf = Buffer.from(expected, "utf8");
    const signatureBuf = Buffer.from(signature, "utf8");

    // Buffers must be the same length for timingSafeEqual
    if (expectedBuf.length !== signatureBuf.length) {
      return false;
    }

    return crypto.timingSafeEqual(expectedBuf, signatureBuf);
  } catch {
    return false;
  }
}

/**
 * POST /api/webhooks/lemonsqueezy
 *
 * Receives and processes Lemon Squeezy subscription webhook events.
 * Verifies the HMAC-SHA256 signature before processing any payload.
 *
 * Handled events:
 *   - subscription_created  → upsert with status "active"
 *   - subscription_updated  → upsert status, renewsAt, expiresAt, cancelledAt
 *   - subscription_cancelled → upsert status "cancelled", cancelledAt, expiresAt
 *   - subscription_expired  → upsert status "expired", expiresAt
 *   - (all others)          → 200 no-op
 *
 * Requirements: 3.1–3.9, 5.1, 5.2
 */
export async function POST(req: NextRequest) {
  // Read the raw body as text so we can verify the signature against the
  // exact bytes that were signed by Lemon Squeezy.
  const body = await req.text();

  // Validate the webhook secret is configured.
  const webhookSecret = process.env.LEMONSQUEEZY_WEBHOOK_SECRET;
  if (!webhookSecret) {
    console.error("[webhook] LEMONSQUEEZY_WEBHOOK_SECRET is not set");
    return new NextResponse("Webhook secret not configured", { status: 400 });
  }

  // Verify the request signature before processing the payload.
  const signature = req.headers.get("X-Signature") ?? "";
  if (!signature || !verifySignature(body, signature, webhookSecret)) {
    console.warn("[webhook] Signature verification failed");
    return new NextResponse("Invalid signature", { status: 401 });
  }

  // Parse the verified payload.
  let payload: any;
  try {
    payload = JSON.parse(body);
  } catch {
    console.error("[webhook] Failed to parse JSON body");
    return new NextResponse("Invalid JSON", { status: 400 });
  }

  const eventName: string = payload?.meta?.event_name ?? "";
  const customData = payload?.meta?.custom_data ?? {};
  const attributes = payload?.data?.attributes ?? {};
  const subscriptionId: string = payload?.data?.id ?? "";

  // Guard: uid must be present in custom data for all subscription events.
  const uid: string | undefined = customData?.uid;
  if (!uid) {
    console.warn(
      `[webhook] Received "${eventName}" event with no uid in custom_data — skipping`
    );
    return new NextResponse("OK", { status: 200 });
  }

  // Connect to the database.
  try {
    await dbConnect();
  } catch (err) {
    console.error("[webhook] Database connection failed:", err);
    return new NextResponse("Database connection failed", { status: 500 });
  }

  // Guard: the user must exist in ReviewQuest before we persist subscription data.
  const user = await getUser(uid);
  if (!user) {
    console.warn(
      `[webhook] Received "${eventName}" event for unknown uid "${uid}" — skipping`
    );
    return new NextResponse("OK", { status: 200 });
  }

  // Dispatch on event type and upsert the Subscription document.
  try {
    switch (eventName) {
      case "subscription_created": {
        // Create or replace the subscription record with active status.
        await upsertSubscription(uid, {
          uid,
          lemonSqueezySubscriptionId: subscriptionId,
          lemonSqueezyCustomerId: String(attributes.customer_id ?? ""),
          variantId: String(attributes.variant_id ?? ""),
          status: "active",
          subscribedAt: new Date(),
          renewsAt: attributes.renews_at ? new Date(attributes.renews_at) : undefined,
        });
        break;
      }

      case "subscription_updated": {
        // Sync mutable fields that Lemon Squeezy may change over the lifetime
        // of a subscription (status, renewal date, expiry, cancellation date).
        await upsertSubscription(uid, {
          status: attributes.status,
          renewsAt: attributes.renews_at ? new Date(attributes.renews_at) : undefined,
          expiresAt: attributes.ends_at ? new Date(attributes.ends_at) : undefined,
          cancelledAt: attributes.cancelled_at
            ? new Date(attributes.cancelled_at)
            : undefined,
        });
        break;
      }

      case "subscription_cancelled": {
        // Mark as cancelled and record when access will end.
        await upsertSubscription(uid, {
          status: "cancelled",
          cancelledAt: new Date(),
          expiresAt: attributes.ends_at ? new Date(attributes.ends_at) : undefined,
        });
        break;
      }

      case "subscription_expired": {
        // Mark as expired and record the expiry date.
        await upsertSubscription(uid, {
          status: "expired",
          expiresAt: attributes.ends_at ? new Date(attributes.ends_at) : undefined,
        });
        break;
      }

      default: {
        // Unrecognized event — acknowledge receipt without taking action.
        // This prevents Lemon Squeezy from retrying events we don't handle.
        console.info(`[webhook] Unrecognized event "${eventName}" — no-op`);
        return new NextResponse("OK", { status: 200 });
      }
    }
  } catch (err) {
    console.error(`[webhook] DB write failed for event "${eventName}":`, err);
    return new NextResponse("Internal server error", { status: 500 });
  }

  return new NextResponse("OK", { status: 200 });
}
