import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { lemonSqueezySetup, createCheckout } from "@lemonsqueezy/lemonsqueezy.js";
import { checkAuth } from "@/lib/services/middleware";
import dbConnect from "@/lib/db/db";
import { getSubscriptionByUid } from "@/lib/db/subscription";
import { isProServer } from "@/lib/utils/planUtils.server";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  // Verify authentication — pass isAuthPage: true so checkAuth returns null
  // instead of redirecting when the session is missing or invalid.
  const claims = await checkAuth();
  if (!claims) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const uid: string = claims.uid;
  const userEmail: string = claims.email ?? "";

  // Connect to the database and check for an existing active subscription.
  try {
    await dbConnect();
  } catch (err) {
    console.error("[checkout] Database connection failed:", err);
    return NextResponse.json(
      { error: "Database connection failed" },
      { status: 500 }
    );
  }

  const existingSubscription = await getSubscriptionByUid(uid);
  if (isProServer(existingSubscription)) {
    return NextResponse.json(
      { error: "You already have Pro access." },
      { status: 400 }
    );
  }

  // Validate required environment variables before making any external calls.
  const apiKey = process.env.LEMONSQUEEZY_API_KEY;
  const storeId = process.env.LEMONSQUEEZY_STORE_ID;
  const variantId = process.env.LEMONSQUEEZY_VARIANT_ID;

  if (!apiKey) {
    console.error("[checkout] LEMONSQUEEZY_API_KEY is not set");
    return NextResponse.json(
      { error: "Service misconfigured: missing LEMONSQUEEZY_API_KEY" },
      { status: 500 }
    );
  }
  if (!storeId) {
    console.error("[checkout] LEMONSQUEEZY_STORE_ID is not set");
    return NextResponse.json(
      { error: "Service misconfigured: missing LEMONSQUEEZY_STORE_ID" },
      { status: 500 }
    );
  }
  if (!variantId) {
    console.error("[checkout] LEMONSQUEEZY_VARIANT_ID is not set");
    return NextResponse.json(
      { error: "Service misconfigured: missing LEMONSQUEEZY_VARIANT_ID" },
      { status: 500 }
    );
  }

  // Create a Lemon Squeezy hosted checkout session.
  try {
    lemonSqueezySetup({ apiKey });

    // Build the redirect URL from the incoming request origin so it works
    // in both development and production environments.
    const origin = req.nextUrl.origin;
    const redirectUrl = `${origin}/dashboard/subscription/success`;

    const { data, error } = await createCheckout(storeId, variantId, {
      checkoutData: {
        // Pass the user's uid as custom data so the webhook can link the
        // subscription back to the correct ReviewQuest account.
        custom: { uid },
        email: userEmail,
      },
      productOptions: {
        // Redirect back to the Command Center after a successful purchase.
        redirectUrl,
      },
    });

    if (error || !data?.data?.attributes?.url) {
      console.error("[checkout] Lemon Squeezy SDK error:", error);
      return NextResponse.json(
        { error: "Failed to create checkout session" },
        { status: 500 }
      );
    }

    return NextResponse.json({ url: data.data.attributes.url });
  } catch (err) {
    console.error("[checkout] Unexpected error creating checkout:", err);
    return NextResponse.json(
      { error: "Failed to create checkout session" },
      { status: 500 }
    );
  }
}
