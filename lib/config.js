export const MAX_STUDENTS = 70;
export const BUCKET = "face-images";

// 20 photos per student, in this order. Variety (angle + expression) is what
// makes a face-recognition model robust, so we ask for all of these.
export const STEPS = [
  { key: "front", text: "Look straight at the camera", count: 7 },
  { key: "smile", text: "Smile naturally", count: 3 },
  { key: "right", text: "Turn your head slightly to YOUR right", count: 3 },
  { key: "left",  text: "Turn your head slightly to YOUR left", count: 3 },
  { key: "up",    text: "Tilt your chin slightly up", count: 2 },
  { key: "down",  text: "Tilt your chin slightly down", count: 2 },
];
export const SEQUENCE = STEPS.flatMap((s) => Array(s.count).fill(s));
export const IMAGES_PER_STUDENT = SEQUENCE.length; // 20
