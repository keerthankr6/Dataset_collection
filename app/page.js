"use client";
import { useEffect, useRef, useState } from "react";
import { createClient } from "@supabase/supabase-js";
import { BUCKET, SEQUENCE, IMAGES_PER_STUDENT } from "../lib/config";
import { evaluateFrame } from "../lib/faceChecks";

const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const MODEL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

export default function Home() {
  const [stage, setStage] = useState("form"); // form | camera | review | uploading | done
  const [form, setForm] = useState({ name: "", usn: "", email: "", consent: false });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState(null);
  const [thumbs, setThumbs] = useState([]);
  const [fb, setFb] = useState({ ok: false, msg: "Starting camera..." });
  const [flash, setFlash] = useState(false);
  const [progress, setProgress] = useState(0);

  const videoRef = useRef(null), workRef = useRef(null), streamRef = useRef(null), lmRef = useRef(null);
  const rafRef = useRef(0), shots = useRef([]), baseline = useRef(null);
  const hold = useRef(0), lastShot = useRef(0), lastT = useRef(-1), prev = useRef(null), uploads = useRef([]);

  useEffect(() => {
    fetch("/api/status").then((r) => r.json()).then(setInfo).catch(() => {});
  }, []);

  // ---------- camera + validation loop ----------
  useEffect(() => {
    if (stage !== "camera") return;
    let dead = false;

    const capture = (r) => {
      const v = videoRef.current;
      const sc = Math.min(1, 1280 / v.videoWidth);
      const c = document.createElement("canvas");
      c.width = Math.round(v.videoWidth * sc); c.height = Math.round(v.videoHeight * sc);
      c.getContext("2d").drawImage(v, 0, 0, c.width, c.height); // saved un-mirrored
      shots.current.push(c.toDataURL("image/jpeg", 0.92));
      if (SEQUENCE[shots.current.length - 1].key === "front" && baseline.current == null) baseline.current = r.pitch;
      setThumbs([...shots.current]);
      setFlash(true); setTimeout(() => setFlash(false), 120);
      if (shots.current.length >= IMAGES_PER_STUDENT) setStage("review");
    };

    const loop = () => {
      const v = videoRef.current, lm = lmRef.current;
      if (v && lm && v.readyState >= 2 && v.currentTime !== lastT.current && shots.current.length < IMAGES_PER_STUDENT) {
        lastT.current = v.currentTime;
        const step = SEQUENCE[shots.current.length];
        const res = lm.detectForVideo(v, performance.now());
        const r = evaluateFrame({ res, video: v, canvas: workRef.current, step: step.key, baseline: baseline.current });
        const now = performance.now();
        let out = r;
        if (r.ok && prev.current && Math.abs(r.cx - prev.current.cx) + Math.abs(r.cy - prev.current.cy) > 0.02) {
          out = { ok: false, msg: "Hold still" };
        }
        prev.current = r.ok ? r : null;
        if (out.ok) {
          if (!hold.current) hold.current = now;
          if (now - hold.current >= 600 && now - lastShot.current >= 800) {
            capture(r); hold.current = 0; lastShot.current = now;
          }
        } else hold.current = 0;
        setFb((p) => (p.msg === out.msg && p.ok === out.ok ? p : { ok: out.ok, msg: out.msg }));
      }
      rafRef.current = requestAnimationFrame(loop);
    };

    (async () => {
      try {
        setFb({ ok: false, msg: "Loading face detector..." });
        if (!lmRef.current) {
          const { FaceLandmarker, FilesetResolver } = await import("@mediapipe/tasks-vision");
          const fileset = await FilesetResolver.forVisionTasks(WASM);
          const make = (delegate) =>
            FaceLandmarker.createFromOptions(fileset, {
              baseOptions: { modelAssetPath: MODEL, delegate },
              runningMode: "VIDEO", numFaces: 2, outputFaceBlendshapes: true,
            });
          try { lmRef.current = await make("GPU"); } catch { lmRef.current = await make("CPU"); }
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false,
        });
        if (dead) { stream.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = stream;
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        hold.current = 0; prev.current = null;
        loop();
      } catch (e) {
        setFb({
          ok: false,
          msg: e?.name === "NotAllowedError"
            ? "Camera blocked. Allow camera access in your browser settings, then reload."
            : "Could not start the camera: " + (e?.message || e),
        });
      }
    })();

    return () => {
      dead = true;
      cancelAnimationFrame(rafRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [stage]);

  // ---------- actions ----------
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });

  const start = async (e) => {
    e.preventDefault(); setErr(""); setBusy(true);
    try {
      const r = await fetch("/api/register", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Something went wrong");
      uploads.current = d.uploads;
      shots.current = []; baseline.current = null; setThumbs([]);
      setStage("camera");
    } catch (e2) { setErr(e2.message); }
    setBusy(false);
  };

  const retake = () => { shots.current = []; baseline.current = null; setThumbs([]); setErr(""); setStage("camera"); };

  const submit = async () => {
    setErr(""); setProgress(0); setStage("uploading");
    try {
      const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
      const queue = uploads.current.map((u, i) => ({ u, i }));
      let done = 0;
      const worker = async () => {
        while (queue.length) {
          const { u, i } = queue.shift();
          const blob = await (await fetch(shots.current[i])).blob();
          let lastErr = null;
          for (let t = 0; t < 3; t++) {
            const { error } = await sb.storage.from(BUCKET).uploadToSignedUrl(u.path, u.token, blob, { contentType: "image/jpeg" });
            lastErr = error;
            if (!error) break;
            await new Promise((r) => setTimeout(r, 800 * (t + 1)));
          }
          if (lastErr) throw lastErr;
          setProgress(++done);
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      const r = await fetch("/api/complete", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ usn: form.usn, email: form.email }),
      });
      if (!r.ok) throw new Error((await r.json()).error || "Could not finish");
      setStage("done");
    } catch (e) {
      setErr("Upload failed: " + (e?.message || e) + ". Check your internet and press Submit again.");
      setStage("review");
    }
  };

  const idx = thumbs.length;
  const cur = SEQUENCE[Math.min(idx, IMAGES_PER_STUDENT - 1)];

  return (
    <main>
      <h1>Class face data collection</h1>
      <p className="mute">
        Takes about 2 minutes. You will take {IMAGES_PER_STUDENT} guided photos; the camera captures each one
        automatically when your face looks good.
        {info && ` ${Math.max(0, info.max - info.total)} of ${info.max} spots left.`}
      </p>

      {stage === "form" && (
        <form className="card" onSubmit={start}>
          <label htmlFor="name">Full name</label>
          <input id="name" type="text" required value={form.name} onChange={set("name")} autoComplete="name" />
          <label htmlFor="usn">USN</label>
          <input id="usn" type="text" required value={form.usn} onChange={set("usn")} autoCapitalize="characters" placeholder="e.g. 4XX21EC001" />
          <label htmlFor="email">Email</label>
          <input id="email" type="email" required value={form.email} onChange={set("email")} autoComplete="email" />
          <label className="check">
            <input type="checkbox" checked={form.consent} onChange={set("consent")} required />
            <span>I agree that my name, USN, email and face photos will be collected and used only to train a
              face-recognition model for this class project. I can ask the organiser to delete my data.</span>
          </label>
          <ul className="tips">
            <li>Use Chrome or Safari (not the WhatsApp/Instagram in-app browser).</li>
            <li>Sit in good light facing a window or lamp. Remove cap, mask and sunglasses.</li>
            <li>Keep your face inside the oval, about an arm's length from the camera.</li>
          </ul>
          {err && <div className="err" role="alert">{err}</div>}
          <div className="row"><button disabled={busy || !form.consent}>{busy ? "Checking..." : "Start camera"}</button></div>
        </form>
      )}

      {stage === "camera" && (
        <section className="card">
          <div className="stage">
            <video ref={videoRef} playsInline muted />
            <div className="ring"><i className={fb.ok ? "ok" : "bad"} /></div>
            <div className={"flash" + (flash ? " on" : "")} />
          </div>
          <div className="prompt">{cur.text}</div>
          <div className={"fb " + (fb.ok ? "ok" : "bad")} aria-live="polite">{fb.msg}</div>
          <div className="bar"><b style={{ width: `${(idx / IMAGES_PER_STUDENT) * 100}%` }} /></div>
          <p className="mute" style={{ marginTop: 8 }}>Photo {Math.min(idx + 1, IMAGES_PER_STUDENT)} of {IMAGES_PER_STUDENT}</p>
          <div className="grid">{thumbs.map((t, i) => <img key={i} src={t} alt="" />)}</div>
        </section>
      )}

      {(stage === "review" || stage === "uploading") && (
        <section className="card">
          <h2>Review your {IMAGES_PER_STUDENT} photos</h2>
          <p className="mute">Check that your face is clear in all of them. If not, retake.</p>
          <div className="grid">{thumbs.map((t, i) => <img key={i} src={t} alt={`Photo ${i + 1}`} />)}</div>
          {stage === "uploading" && (
            <>
              <div className="bar"><b style={{ width: `${(progress / IMAGES_PER_STUDENT) * 100}%` }} /></div>
              <p className="mute" style={{ marginTop: 8 }}>Uploading {progress} / {IMAGES_PER_STUDENT}. Keep this page open.</p>
            </>
          )}
          {err && <div className="err" role="alert">{err}</div>}
          <div className="row">
            <button onClick={submit} disabled={stage === "uploading"}>Submit photos</button>
            <button className="ghost" onClick={retake} disabled={stage === "uploading"}>Retake all</button>
          </div>
        </section>
      )}

      {stage === "done" && (
        <section className="card done">
          <h2>All done, thank you, {form.name.split(" ")[0]}!</h2>
          <p className="mute">Your {IMAGES_PER_STUDENT} photos were saved. You can close this page.</p>
        </section>
      )}

      <canvas ref={workRef} hidden />
    </main>
  );
}
