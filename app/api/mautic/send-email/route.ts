import { NextResponse } from "next/server";
import { dispatchMauticEmail, verifyControlPlaneSession } from "@/lib/mautic-server";

export async function POST(request: Request) {
  const auth = await verifyControlPlaneSession(request);
  if (!auth.ok) {
    return NextResponse.json({ success: false, message: auth.message }, { status: auth.status });
  }

  try {
    const body = (await request.json()) as {
      emailId?: number;
      mode?: "segment" | "contact";
      contactId?: number;
    };

    const emailId = Number(body.emailId);
    if (!Number.isFinite(emailId) || emailId <= 0) {
      return NextResponse.json({ success: false, message: "Valid emailId is required." }, { status: 400 });
    }

    const mode = body.mode === "contact" ? "contact" : "segment";
    const result = await dispatchMauticEmail(emailId, mode, body.contactId);
    return NextResponse.json({
      success: true,
      message: result.message,
      data: result,
    });
  } catch (err) {
    return NextResponse.json(
      {
        success: false,
        message: err instanceof Error ? err.message : "Failed to dispatch Mautic email.",
      },
      { status: 502 }
    );
  }
}
