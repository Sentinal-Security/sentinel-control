import { NextResponse } from "next/server";
import { toggleMauticPublish, verifyControlPlaneSession } from "@/lib/mautic-server";

export async function POST(request: Request) {
  const auth = await verifyControlPlaneSession(request);
  if (!auth.ok) {
    return NextResponse.json({ success: false, message: auth.message }, { status: auth.status });
  }

  try {
    const body = (await request.json()) as {
      targetType?: "campaign" | "email" | "all_campaigns";
      id?: number;
      isPublished?: boolean;
    };

    const targetType = body.targetType;
    if (targetType !== "campaign" && targetType !== "email" && targetType !== "all_campaigns") {
      return NextResponse.json(
        { success: false, message: "targetType must be 'campaign', 'email', or 'all_campaigns'." },
        { status: 400 }
      );
    }

    if (typeof body.isPublished !== "boolean") {
      return NextResponse.json({ success: false, message: "Boolean isPublished is required." }, { status: 400 });
    }

    const result = await toggleMauticPublish(targetType, body.isPublished, body.id);
    return NextResponse.json({
      success: true,
      message: result.message,
      data: result,
    });
  } catch (err) {
    return NextResponse.json(
      {
        success: false,
        message: err instanceof Error ? err.message : "Failed to update Mautic publish state.",
      },
      { status: 502 }
    );
  }
}
