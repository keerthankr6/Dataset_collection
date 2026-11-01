import { NextResponse } from "next/server";
import { admin } from "../../../lib/server";
import { MAX_STUDENTS } from "../../../lib/config";

export const dynamic = "force-dynamic";

export async function GET() {
  const { count } = await admin().from("students").select("id", { count: "exact", head: true });
  return NextResponse.json({ total: count ?? 0, max: MAX_STUDENTS });
}
