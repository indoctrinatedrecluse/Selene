import { NextResponse } from "next/server";
import { SELENE_VERSION, SELENE_EDITION } from "@/lib/version";

export async function GET() {
  // Which engine is answering: the bundled local desktop runtime or the hosted
  // Cloud Run deployment. `SELENE_DATA_DIR` is only set by the desktop sidecar.
  const engine = process.env.SELENE_DATA_DIR ? "local-desktop" : "hosted";
  return NextResponse.json(
    {
      status: "ok",
      service: "selene-backend",
      version: SELENE_VERSION,
      edition: SELENE_EDITION,
      engine,
      timestamp: new Date().toISOString(),
    },
    {
      headers: {
        // The desktop splash screen probes the loopback engine from the
        // Tauri origin before navigating, so this probe must be readable
        // cross-origin. It exposes build metadata only.
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store",
      },
    }
  );
}
