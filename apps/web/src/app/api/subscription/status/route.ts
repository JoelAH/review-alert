import "server-only";
import { NextResponse } from "next/server";
import { checkAuth } from "@/lib/services/middleware";
import dbConnect from "@/lib/db/db";
import { getSubscriptionByUid } from "@/lib/db/subscription";
import { isProServer } from "@/lib/utils/planUtils.server";

export const dynamic = "force-dynamic";

export async function GET() {
  const claims = await checkAuth();
  if (!claims) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    await dbConnect();
  } catch {
    return NextResponse.json({ error: "Database connection failed" }, { status: 500 });
  }

  const subscription = await getSubscriptionByUid(claims.uid);

  return NextResponse.json({
    status: subscription?.status ?? null,
    isPro: isProServer(subscription),
    proOverride: subscription?.proOverride === true,
  });
}
