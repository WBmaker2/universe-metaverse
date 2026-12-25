import { hasFirebaseConfig } from "@/lib/firebase/config";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({
    ok: true,
    mode: hasFirebaseConfig() ? "firebase-ready" : "local-demo",
    timestamp: new Date().toISOString(),
  });
}
