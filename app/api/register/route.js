import { NextResponse } from "next/server";
import { admin } from "../../../lib/server";
import { BUCKET, IMAGES_PER_STUDENT, MAX_STUDENTS } from "../../../lib/config";

export const dynamic = "force-dynamic";
const bad = (error, status = 400) => NextResponse.json({ error }, { status });

export async function POST(req) {
  let b;
  try { b = await req.json(); } catch { return bad("Invalid request"); }

  const name = String(b.name || "").trim().replace(/\s+/g, " ");
  const usn = String(b.usn || "").trim().toUpperCase();
  const email = String(b.email || "").trim().toLowerCase();
  if (name.length < 2 || name.length > 80) return bad("Enter your full name");
  if (!/^[A-Z0-9]{6,20}$/.test(usn)) return bad("Enter a valid USN (letters and digits only)");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return bad("Enter a valid email address");
  if (b.consent !== true) return bad("You must tick the consent box to continue");

  const db = admin();
  const { data: ex } = await db.from("students").select("id,email,status").eq("usn", usn).maybeSingle();
  if (ex) {
    if (ex.status === "complete") return bad("This USN has already submitted. Thank you!", 409);
    if (ex.email !== email) return bad("This USN has an unfinished submission with a different email.", 409);
    await db.from("students").update({ name }).eq("id", ex.id);
  } else {
    const { error } = await db.from("students").insert({ name, usn, email, consent: true });
    if (error) {
      return String(error.message).includes("STUDENT_LIMIT_REACHED")
        ? bad(`Collection is closed: ${MAX_STUDENTS} students have already registered.`, 403)
        : bad("Could not save your details. Please try again.", 500);
    }
  }

  try {
    const uploads = await Promise.all(
      Array.from({ length: IMAGES_PER_STUDENT }, async (_, i) => {
        const path = `${usn}/${String(i + 1).padStart(2, "0")}.jpg`;
        const { data, error } = await db.storage.from(BUCKET).createSignedUploadUrl(path, { upsert: true });
        if (error) throw error;
        return { path, token: data.token };
      })
    );
    return NextResponse.json({ uploads });
  } catch {
    return bad("Could not prepare upload. Please try again.", 500);
  }
}
