import { NextResponse } from "next/server";
import {
  extractRelayDispatchContext,
  getMauticOverview,
  verifyControlPlaneSession,
} from "@/lib/mautic-server";

export async function GET(request: Request) {
  const auth = await verifyControlPlaneSession(request);
  if (!auth.ok) {
    return NextResponse.json({ success: false, message: auth.message }, { status: auth.status });
  }

  const data = await getMauticOverview(extractRelayDispatchContext(request));
  return NextResponse.json({
    success: data.mode !== "ERROR",
    message: data.statusMessage,
    data,
  });
}
