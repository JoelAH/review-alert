import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { lemonSqueezySetup, cancelSubscription } from "@lemonsqueezy/lemonsqueezy.js";
import { checkAuth } from "@/lib/services/middleware";
import dbConnect from "@/lib/db/db";
import { getSubscriptionByUid } from "@/lib/db/subscription";

export const dynamic = "force-dynamic";

export async function DELETE(_req: NextRequest) {
  const claims = await checkAuth();
  if (!claims) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const apiKey = process.env.LEMONSQUEEZY_API_KEY;
  if (!apiKey) {
    console.error("[cancel] LEMONSQUEEZY_API_KEY is not set");
    return NextResponse.json(
      { error: "Service misconfigured: missing LEMONSQUEEZY_API_KEY" },
      { status: 500 }
    );
  }

  try {
    await dbConnect();
  } catch (err) {
    console.error("[cancel] Database connection failed:", err);
    return NextResponse.json({ error: "Database connection failed" }, { status: 500 });
  }

  const subscription = await getSubscriptionByUid(claims.uid);

  if (!subscription || subscription.status !== "active") {
    return NextResponse.json(
      { error: "No active subscription found." },
      { status: 400 }
    );
  }

  if (!subscription.lemonSqueezySubscriptionId) {
    return NextResponse.json(
      { error: "Subscription ID not found." },
      { status: 400 }
    );
  }

  try {
    lemonSqueezySetup({ apiKey });

    const { error } = await cancelSubscription(
      subscription.lemonSqueezySubscriptionId
    );

    if (error) {
      console.error("[cancel] Lemon Squeezy SDK error:", error);
      return NextResponse.json(
        { error: "Failed to cancel subscription. Please try again." },
        { status: 500 }
      );
    }

    // The webhook (subscription_cancelled) will update the DB automatically.
    // Return success — the UI can optimistically reflect the pending cancellation.
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("[cancel] Unexpected error:", err);
    return NextResponse.json(
      { error: "Failed to cancel subscription. Please try again." },
      { status: 500 }
    );
  }
}
