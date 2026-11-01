// Per-frame image validation. Tune the numbers below if your classmates'
// cameras are too strict / too lenient.
const SHARP_MIN = 12;           // blur threshold (higher = stricter)
const DARK = 70, BRIGHT = 200;  // mean face brightness range (0-255)

const no = (msg) => ({ ok: false, msg });

function quality(video, canvas, b) {
  const N = 96;
  canvas.width = N; canvas.height = N;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(video, b.x, b.y, b.w, b.h, 0, 0, N, N);
  const d = ctx.getImageData(0, 0, N, N).data;
  const g = new Float32Array(N * N);
  let sum = 0;
  for (let i = 0; i < N * N; i++) {
    g[i] = 0.299 * d[4 * i] + 0.587 * d[4 * i + 1] + 0.114 * d[4 * i + 2];
    sum += g[i];
  }
  let s = 0, s2 = 0, n = 0;
  for (let y = 1; y < N - 1; y++)
    for (let x = 1; x < N - 1; x++) {
      const i = y * N + x;
      const l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - N] - g[i + N]; // Laplacian
      s += l; s2 += l * l; n++;
    }
  return { mean: sum / (N * N), sharp: s2 / n - (s / n) ** 2 };
}

export function evaluateFrame({ res, video, canvas, step, baseline }) {
  const faces = res?.faceLandmarks || [];
  if (!faces.length) return no("No face found. Look at the camera");
  if (faces.length > 1) return no("Only one person in the frame, please");
  const lm = faces[0];

  let minX = 1, minY = 1, maxX = 0, maxY = 0;
  for (const p of lm) {
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
  }
  const vw = video.videoWidth, vh = video.videoHeight;
  const size = Math.max((maxX - minX) * vw, (maxY - minY) * vh) / Math.min(vw, vh);
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;

  if (minX < 0.02 || maxX > 0.98 || minY < 0.02 || maxY > 0.98) return no("Your whole face must be inside the frame");
  if (size < 0.38) return no("Move closer to the camera");
  if (size > 0.9) return no("Move back a little");
  if (Math.abs(cx - 0.5) > 0.18 || Math.abs(cy - 0.5) > 0.18) return no("Centre your face in the oval");

  const bs = {};
  for (const c of res.faceBlendshapes?.[0]?.categories || []) bs[c.categoryName] = c.score;
  const blink = ((bs.eyeBlinkLeft || 0) + (bs.eyeBlinkRight || 0)) / 2;
  const smile = ((bs.mouthSmileLeft || 0) + (bs.mouthSmileRight || 0)) / 2;
  const jaw = bs.jawOpen || 0;
  if (blink > (step === "down" ? 0.75 : 0.55)) return no("Keep your eyes open");
  if (jaw > (step === "smile" ? 0.6 : 0.4)) return no("Close your mouth");

  const e1 = lm[33], e2 = lm[263];
  const roll = Math.abs((Math.atan2(e2.y - e1.y, e2.x - e1.x) * 180) / Math.PI);
  if (roll > 12) return no("Keep your head upright, don't tilt sideways");

  const box = {
    x: Math.max(0, minX * vw), y: Math.max(0, minY * vh),
    w: Math.max(1, (maxX - minX) * vw), h: Math.max(1, (maxY - minY) * vh),
  };
  const q = quality(video, canvas, box);
  if (q.mean < DARK) return no("Too dark. Face a light or window");
  if (q.mean > BRIGHT) return no("Too bright. Avoid strong light behind or on you");
  if (q.sharp < SHARP_MIN) return no("Image is blurry. Hold still / wipe the camera lens");

  // Head pose from landmarks (camera image is NOT mirrored here).
  const nose = lm[1], left = lm[234], right = lm[454], top = lm[10], chin = lm[152];
  const yawDev = (nose.x - left.x) / (right.x - left.x) - 0.5; // negative = user turned to THEIR right
  const pitch = (nose.y - top.y) / (chin.y - top.y);           // smaller = chin up, larger = chin down
  const base = baseline ?? 0.6;
  const turn = (t) => (t < 0.12 ? "Turn a little more" : t > 0.32 ? "Too far. Turn back slightly" : null);
  const tilt = (t) => (Math.abs(yawDev) > 0.1 ? "Face forward while tilting" : t < 0.04 ? "Tilt your chin a little more" : t > 0.2 ? "Too much. Tilt back slightly" : null);

  let pm = null;
  if (step === "front" || step === "smile") {
    if (Math.abs(yawDev) > 0.07) pm = "Look straight at the camera";
    else if (baseline == null ? pitch < 0.45 || pitch > 0.75 : Math.abs(pitch - baseline) > 0.05) pm = "Keep your head level";
    else if (step === "smile" && smile < 0.45) pm = "Smile naturally";
    else if (step === "front" && smile > 0.5) pm = "Relax. Neutral expression for this one";
  } else if (step === "right") pm = turn(-yawDev);
  else if (step === "left") pm = turn(yawDev);
  else if (step === "up") pm = tilt(base - pitch);
  else if (step === "down") pm = tilt(pitch - base);

  if (pm) return no(pm);
  return { ok: true, msg: "Perfect. Hold still", pitch, cx, cy };
}
