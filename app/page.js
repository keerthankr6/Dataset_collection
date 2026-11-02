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
  const [voiceReady, setVoiceReady] = useState(false);
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceHint, setVoiceHint] = useState("Voice assistant ready");

  const videoRef = useRef(null), workRef = useRef(null), streamRef = useRef(null), lmRef = useRef(null);
  const rafRef = useRef(0), shots = useRef([]), baseline = useRef(null);
  const hold = useRef(0), lastShot = useRef(0), lastT = useRef(-1), prev = useRef(null), uploads = useRef([]);
  const recognitionRef = useRef(null);

  const idx = thumbs.length;
  const cur = SEQUENCE[Math.min(idx, IMAGES_PER_STUDENT - 1)];

  const speak = (text) => {
    if (!text || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "en-IN";
    utter.rate = 1.05;
    utter.pitch = 1.1;
    window.speechSynthesis.speak(utter);
  };

  useEffect(() => {
    fetch("/api/status").then((r) => r.json()).then(setInfo).catch(() => {});
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setVoiceReady(false);
      setVoiceHint("Voice commands are not supported in this browser");
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = "en-IN";
    recognition.continuous = false;
    recognition.interimResults = false;

    recognition.onstart = () => setVoiceListening(true);
    recognition.onend = () => setVoiceListening(false);
    recognition.onresult = (event) => {
      const command = event.results[0][0].transcript.toLowerCase().trim();
      setVoiceHint(`Heard: "${command}"`);
      handleVoiceCommand(command);
    };
    recognition.onerror = () => setVoiceHint("Voice command unavailable right now");

    recognitionRef.current = recognition;
    setVoiceReady(true);

    return () => recognition.stop();
  }, []);

  useEffect(() => {
    if (stage === "form") {
      speak("Please enter your details and say start camera to begin the face capture process.");
      return;
    }
    if (stage === "camera") {
      const actionText = cur?.text || "Follow the instructions on screen";
      speak(actionText);
    }
    if (stage === "review") {
      speak("Review your photos. Say submit to upload, or retake to start again.");
    }
    if (stage === "uploading") {
      speak("Uploading your face photos. Please keep this page open.");
    }
    if (stage === "done") {
      speak("Face capture complete. Thank you.");
    }
  }, [stage, cur?.text]);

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
      speak("Photo captured. Keep going.");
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
      speak("Camera started. Follow the instructions and keep your face centered.");
    } catch (e2) { setErr(e2.message); }
    setBusy(false);
  };

  const retake = () => { shots.current = []; baseline.current = null; setThumbs([]); setErr(""); setStage("camera"); speak("Retaking all photos. Please wait for the camera to reset."); };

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

  const toggleVoice = () => {
    if (!recognitionRef.current) {
      setVoiceHint("Voice commands are not available in this browser");
      return;
    }

    if (voiceListening) {
      recognitionRef.current.stop();
      setVoiceListening(false);
      setVoiceHint("Voice assistant paused");
      return;
    }

    try {
      recognitionRef.current.start();
      setVoiceHint("Listening for commands: start camera, submit, retake");
    } catch {
      setVoiceHint("Voice assistant is already listening");
    }
  };

  const handleVoiceCommand = (command) => {
    if (!command) return;
    const next = command.toLowerCase();
    if (/(start camera|begin camera|start|continue)/.test(next) && stage === "form") {
      const formValid = form.name && form.usn && form.email && form.consent;
      if (formValid) {
        const startButton = document.getElementById("start-camera-button");
        startButton?.click();
      } else {
        speak("Please fill in your details and consent before starting the camera.");
      }
      return;
    }
    if (/(capture|take photo|shoot|next photo)/.test(next) && stage === "camera") {
      const currentEvent = new Event("click");
      document.getElementById("capture-voice-button")?.dispatchEvent(currentEvent);
      return;
    }
    if (/(submit|upload)/.test(next) && (stage === "review" || stage === "uploading")) {
      submit();
      return;
    }
    if (/(retake|restart)/.test(next)) {
      retake();
      return;
    }
    if (/(start over|new person)/.test(next)) {
      setStage("form");
      setThumbs([]);
      setErr("");
      setForm({ name: "", usn: "", email: "", consent: false });
      return;
    }
    if (/(close|stop)/.test(next)) {
      if (recognitionRef.current) recognitionRef.current.stop();
      setVoiceListening(false);
    }
  };

  const stageNames = { form: "Profile", camera: "Camera", review: "Review", uploading: "Upload", done: "Complete" };
  const steps = ["Profile", "Camera", "Review", "Upload", "Complete"];
  const currentStepIndex = ["form", "camera", "review", "uploading", "done"].indexOf(stage);

  return (
    <main style={{ maxWidth: 960, margin: "0 auto", padding: "24px 16px 56px", fontFamily: "Arial, sans-serif", color: "#101828" }}>
      <div style={{ background: "linear-gradient(135deg, #eff6ff 0%, #f5f3ff 100%)", border: "1px solid #dbeafe", borderRadius: 18, padding: 18, marginBottom: 18 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div>
            <div style={{ fontSize: 12, letterSpacing: 1.2, textTransform: "uppercase", fontWeight: 700, color: "#4f46e5" }}>Face data collection</div>
            <h1 style={{ margin: "8px 0 0", fontSize: "clamp(1.8rem, 4vw, 2.8rem)" }}>Standard face capture workflow</h1>
          </div>
          <button
            type="button"
            onClick={toggleVoice}
            style={{
              border: "none",
              background: voiceListening ? "#dc2626" : "#111827",
              color: "white",
              borderRadius: 999,
              padding: "10px 16px",
              fontWeight: 700,
              cursor: "pointer",
              boxShadow: "0 10px 30px rgba(17,24,39,0.18)",
            }}
          >
            {voiceListening ? "Stop voice" : voiceReady ? "Voice assist on" : "Voice not supported"}
          </button>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 18 }}>
          {steps.map((label, index) => {
            const active = currentStepIndex >= index;
            const current = currentStepIndex === index;
            return (
              <div
                key={label}
                style={{
                  flex: "1 1 150px",
                  minWidth: 130,
                  borderRadius: 12,
                  padding: "10px 12px",
                  background: active ? (current ? "#4f46e5" : "#c7d2fe") : "#eef2ff",
                  color: active ? "white" : "#374151",
                  fontWeight: current ? 800 : 600,
                  border: current ? "1px solid #4338ca" : "1px solid #e5e7eb",
                  textAlign: "center",
                  transition: "all 0.2s ease",
                }}
              >
                {index + 1}. {label}
              </div>
            );
          })}
        </div>

        <div style={{ marginTop: 14, color: "#374151", fontSize: 14 }}>
          <strong>Voice guide:</strong> {voiceHint}
        </div>
      </div>

      <p style={{ margin: "0 0 18px", color: "#475467", lineHeight: 1.6 }}>
        Takes about 2 minutes. You will take {IMAGES_PER_STUDENT} guided photos; the camera captures each one
        automatically when your face looks good.
        {info && ` ${Math.max(0, info.max - info.total)} of ${info.max} spots left.`}
      </p>

      {stage === "form" && (
        <form className="card" onSubmit={start} style={{ background: "white", border: "1px solid #e5e7eb", borderRadius: 18, padding: 20, boxShadow: "0 12px 30px rgba(15,23,42,0.05)" }}>
          <div style={{ display: "grid", gap: 8, marginBottom: 12 }}>
            <label htmlFor="name" style={{ fontWeight: 700 }}>Full name</label>
            <input id="name" type="text" required value={form.name} onChange={set("name")} autoComplete="name" style={inputStyle} />
            <label htmlFor="usn" style={{ fontWeight: 700, marginTop: 8 }}>USN</label>
            <input id="usn" type="text" required value={form.usn} onChange={set("usn")} autoCapitalize="characters" placeholder="e.g. 4XX21EC001" style={inputStyle} />
            <label htmlFor="email" style={{ fontWeight: 700, marginTop: 8 }}>Email</label>
            <input id="email" type="email" required value={form.email} onChange={set("email")} autoComplete="email" style={inputStyle} />
          </div>

          <label style={{ display: "flex", gap: 10, alignItems: "flex-start", marginTop: 12, color: "#374151", lineHeight: 1.5 }}>
            <input type="checkbox" checked={form.consent} onChange={set("consent")} required />
            <span>I agree that my name, USN, email and face photos will be collected and used only to train a face-recognition model for this class project. I can ask the organiser to delete my data.</span>
          </label>

          <ul style={{ margin: "18px 0 0", paddingLeft: 18, color: "#475467", lineHeight: 1.7 }}>
            <li>Use Chrome or Safari (not the WhatsApp/Instagram in-app browser).</li>
            <li>Sit in good light facing a window or lamp. Remove cap, mask and sunglasses.</li>
            <li>Keep your face inside the oval, about an arm's length from the camera.</li>
          </ul>

          {err && <div style={errorStyle} role="alert">{err}</div>}

          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 20 }}>
            <button id="start-camera-button" type="submit" disabled={busy || !form.consent} style={primaryButtonStyle}>
              {busy ? "Checking..." : "Start camera"}
            </button>
          </div>
        </form>
      )}

      {stage === "camera" && (
        <section className="card" style={{ background: "white", border: "1px solid #e5e7eb", borderRadius: 18, padding: 20, boxShadow: "0 12px 30px rgba(15,23,42,0.05)" }}>
          <div style={{ position: "relative", display: "grid", placeItems: "center", background: "#111827", borderRadius: 18, overflow: "hidden", minHeight: 460 }}>
            <video ref={videoRef} playsInline muted style={{ width: "100%", maxHeight: 600, objectFit: "cover", display: "block" }} />
            <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", pointerEvents: "none" }}>
              <div style={{ width: "72%", height: "84%", border: `4px solid ${fb.ok ? "#34d399" : "#fbbf24"}`, borderRadius: "50%", boxShadow: "inset 0 0 0 2px rgba(255,255,255,0.08)", background: "rgba(255,255,255,0.04)" }} />
            </div>
            <div className={"flash" + (flash ? " on" : "")} style={{ position: "absolute", inset: 0, background: flash ? "rgba(255,255,255,0.45)" : "transparent", transition: "all 0.12s ease" }} />
          </div>

          <div style={{ marginTop: 18, display: "grid", gap: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <div style={{ fontSize: 13, letterSpacing: 1.1, textTransform: "uppercase", fontWeight: 800, color: "#4f46e5" }}>Current shot</div>
              <div style={{ fontWeight: 700, color: "#475467" }}>Photo {Math.min(idx + 1, IMAGES_PER_STUDENT)} of {IMAGES_PER_STUDENT}</div>
            </div>
            <div style={{ fontSize: 22, fontWeight: 800 }}>{cur.text}</div>
            <div style={{ background: fb.ok ? "#ecfdf5" : "#fff7ed", color: fb.ok ? "#065f46" : "#9a5c00", borderRadius: 12, padding: "10px 12px", fontWeight: 700, border: `1px solid ${fb.ok ? "#a7f3d0" : "#fed7aa"}` }} aria-live="polite">{fb.msg}</div>
            <div style={{ background: "#f3f4f6", height: 12, borderRadius: 999, overflow: "hidden" }}>
              <b style={{ display: "block", height: "100%", width: `${(idx / IMAGES_PER_STUDENT) * 100}%`, background: "linear-gradient(90deg, #4f46e5 0%, #10b981 100%)" }} />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(72px, 1fr))", gap: 8 }}>
              {thumbs.map((t, i) => <img key={i} src={t} alt="" style={{ width: "100%", aspectRatio: "1 / 1", objectFit: "cover", borderRadius: 10, border: "1px solid #e5e7eb" }} />)}
            </div>
            <button id="capture-voice-button" type="button" onClick={() => {}} style={{ display: "none" }} aria-label="Capture hidden action" />
          </div>
        </section>
      )}

      {(stage === "review" || stage === "uploading") && (
        <section className="card" style={{ background: "white", border: "1px solid #e5e7eb", borderRadius: 18, padding: 20, boxShadow: "0 12px 30px rgba(15,23,42,0.05)" }}>
          <h2 style={{ marginTop: 0 }}>Review your {IMAGES_PER_STUDENT} photos</h2>
          <p style={{ color: "#475467", marginTop: 0 }}>Check that your face is clear in all of them. If not, retake.</p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12, marginBottom: 20 }}>
            {thumbs.map((t, i) => <img key={i} src={t} alt={`Photo ${i + 1}`} style={{ width: "100%", aspectRatio: "1 / 1", objectFit: "cover", borderRadius: 12, border: "1px solid #e5e7eb" }} />)}
          </div>
          {stage === "uploading" && (
            <>
              <div style={{ background: "#f3f4f6", height: 12, borderRadius: 999, overflow: "hidden" }}>
                <b style={{ display: "block", height: "100%", width: `${(progress / IMAGES_PER_STUDENT) * 100}%`, background: "linear-gradient(90deg, #4f46e5 0%, #10b981 100%)" }} />
              </div>
              <p style={{ color: "#475467", marginTop: 8 }}>Uploading {progress} / {IMAGES_PER_STUDENT}. Keep this page open.</p>
            </>
          )}
          {err && <div style={errorStyle} role="alert">{err}</div>}
          <div style={{ display: "flex", gap: 12, justifyContent: "flex-end", flexWrap: "wrap" }}>
            <button onClick={submit} disabled={stage === "uploading"} style={primaryButtonStyle}>Submit photos</button>
            <button onClick={retake} disabled={stage === "uploading"} style={ghostButtonStyle}>Retake all</button>
          </div>
        </section>
      )}

      {stage === "done" && (
        <section className="card" style={{ background: "linear-gradient(135deg, #ecfdf5 0%, #eff6ff 100%)", border: "1px solid #a7f3d0", borderRadius: 18, padding: 24, boxShadow: "0 12px 30px rgba(15,23,42,0.05)" }}>
          <h2 style={{ marginTop: 0 }}>All done, thank you, {form.name.split(" ")[0]}!</h2>
          <p style={{ marginBottom: 0, color: "#375C48" }}>Your {IMAGES_PER_STUDENT} photos were saved. You can close this page.</p>
        </section>
      )}

      <canvas ref={workRef} hidden />
    </main>
  );
}

const inputStyle = {
  width: "100%",
  border: "1px solid #d0d5dd",
  borderRadius: 12,
  padding: "12px 14px",
  fontSize: 16,
  outline: "none",
  boxSizing: "border-box",
};

const errorStyle = {
  marginTop: 14,
  background: "#fef2f2",
  border: "1px solid #fecaca",
  color: "#991b1b",
  borderRadius: 12,
  padding: "10px 12px",
  fontWeight: 600,
};

const primaryButtonStyle = {
  border: "none",
  borderRadius: 12,
  background: "linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%)",
  color: "white",
  fontWeight: 800,
  padding: "12px 18px",
  cursor: "pointer",
  boxShadow: "0 12px 24px rgba(79,70,229,0.22)",
};

const ghostButtonStyle = {
  border: "1px solid #d1d5db",
  borderRadius: 12,
  background: "#fff",
  color: "#111827",
  fontWeight: 700,
  padding: "12px 18px",
  cursor: "pointer",
};
