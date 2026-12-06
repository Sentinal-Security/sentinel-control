import { NextResponse } from "next/server";
import { enrollContactsInMauticCampaign, verifyControlPlaneSession } from "@/lib/mautic-server";

export async function POST(request: Request) {
  const auth = await verifyControlPlaneSession(request);
  if (!auth.ok) {
    return NextResponse.json({ success: false, message: auth.message }, { status: auth.status });
  }

  try {
    const body = (await request.json()) as { campaignId?: number; contactIds?: number[] };
    const campaignId = Number(body.campaignId);
    const contactIds = Array.isArray(body.contactIds) ? body.contactIds.map(Number) : [];

    if (!Number.isFinite(campaignId) || campaignId <= 0) {
      return NextResponse.json({ success: false, message: "Valid campaignId is required." }, { status: 400 });
    }
    if (contactIds.length === 0) {
      return NextResponse.json(
        { success: false, message: "At least one Mautic contactId is required to enroll." },
        { status: 400 }
      );
    }

    const result = await enrollContactsInMauticCampaign(campaignId, contactIds);
    return NextResponse.json({
      success: true,
      message: result.message,
      data: result,
    });
  } catch (err) {
    return NextResponse.json(
      {
        success: false,
        message: err instanceof Error ? err.message : "Failed to trigger Mautic campaign.",
      },
      { status: 502 }
    );
  }
}
