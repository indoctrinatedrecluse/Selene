import { NextRequest } from "next/server";
import { getAntigravityStatus } from "@/lib/ai/antigravity";

export const maxDuration = 30;
/**
 * Reports whether the local Antigravity CLI (`agy acp`) is reachable so the chat
 * panel can enable or explain the Antigravity engine before a prompt is sent.
 */
export async function GET(req: NextRequest) {
  const force = req.nextUrl.searchParams.get("refresh") === "1";
  try {
    const status = await getAntigravityStatus(force);
    return Response.json({ success: true, status });
  } catch (err) {
    return Response.json(
      {
        success: false,
        message: err instanceof Error ? err.message : "Antigravity detection failed",
      },
      { status: 500 }
    );
  }
}
