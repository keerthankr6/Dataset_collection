import { NextResponse } from "next/server";
import { admin } from "../../../lib/server";
import { BUCKET, IMAGES_PER_STUDENT } from "../../../lib/config";

export const dynamic = "force-dynamic";
const bad = (error, status = 400) => NextResponse.json({ error }, { status });

export async function POST(req) {
  let b;
  try { b = await req.json(); } catch { return bad("Invalid request"); }
  const usn = String(b.usn || "").trim().toUpperCase();
  const email = String(b.email || "").trim().toLowerCase();

  const db = admin();
  const { data: s } = await db.from("students").select("id,email").eq("usn", usn).maybeSingle();
  if (!s || s.email !== email) return bad("Student not found", 404);

  const { data: files, error } = await db.storage.from(BUCKET).list(usn, { limit: 100 });
  const n = (files || []).filter((f) => f.name.endsWith(".jpg")).length;
  if (error || n < IMAGES_PER_STUDENT) return bad(`Only ${n}/${IMAGES_PER_STUDENT} images arrived. Please submit again.`);

  await db.from("students").update({ status: "complete", image_count: n, completed_at: new Date().toISOString() }).eq("id", s.id);
  return NextResponse.json({ ok: true });
}
