// Downloads every completed student's images into ./dataset/<USN>/01.jpg ...
// and writes ./dataset/students.csv.   Run:  npm run download
import { createClient } from "@supabase/supabase-js";
import fs from "node:fs/promises";
import path from "node:path";

const BUCKET = "face-images";
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const { data: students, error } = await sb.from("students").select("*").eq("status", "complete").order("usn");
if (error) throw error;

const out = path.resolve("dataset");
await fs.mkdir(out, { recursive: true });
const rows = ["usn,name,email,image_count"];

for (const s of students) {
  const dir = path.join(out, s.usn);
  await fs.mkdir(dir, { recursive: true });
  const { data: files } = await sb.storage.from(BUCKET).list(s.usn, { limit: 100 });
  for (const f of (files || []).filter((f) => f.name.endsWith(".jpg"))) {
    const { data, error } = await sb.storage.from(BUCKET).download(`${s.usn}/${f.name}`);
    if (error) { console.error("  failed:", s.usn, f.name, error.message); continue; }
    await fs.writeFile(path.join(dir, f.name), Buffer.from(await data.arrayBuffer()));
  }
  rows.push(`${s.usn},"${s.name.replace(/"/g, '""')}",${s.email},${s.image_count}`);
  console.log("done:", s.usn, s.name);
}
await fs.writeFile(path.join(out, "students.csv"), rows.join("\n"));
console.log(`\n${students.length} students saved to ${out}`);
