import { NextResponse } from "next/server";
import { syncContactsToMautic, SyncUserInput, verifyControlPlaneSession } from "@/lib/mautic-server";

export async function POST(request: Request) {
  const auth = await verifyControlPlaneSession(request);
  if (!auth.ok) {
    return NextResponse.json({ success: false, message: auth.message }, { status: auth.status });
  }

  try {
    const body = (await request.json()) as { contacts?: SyncUserInput[]; segmentId?: number };
    const contacts = Array.isArray(body.contacts) ? body.contacts : [];
    if (contacts.length === 0) {
      return NextResponse.json(
        { success: false, message: "No valid contacts provided to sync." },
        { status: 400 }
      );
    }

    const result = await syncContactsToMautic(contacts, body.segmentId);
    return NextResponse.json({
      success: true,
      message: `Synced ${result.syncedCount} contact(s) to Mautic (${result.mode}).`,
      data: result,
    });
  } catch (err) {
    return NextResponse.json(
      {
        success: false,
        message: err instanceof Error ? err.message : "Failed to sync contacts to Mautic.",
      },
      { status: 502 }
    );
  }
}
