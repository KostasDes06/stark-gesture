
/*
  ==========================================================
  STARKGESTURE
  Hand-gesture futuristic interface

  Stack:
  - Web APIs
  - MediaPipe Tasks Vision
  - HTML Canvas
  - Vanilla JavaScript
  - CSS
  ==========================================================
*/

import {
  FilesetResolver,
  HandLandmarker
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.0.1/+esm";

/* ============================================================
   CONFIG
============================================================ */

const CONFIG = {
  WASM_URL:
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.0.1/wasm",

  MODEL_URL:
    "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",

  maxHands: 1,

  minDetectionConfidence: 0.55,
  minPresenceConfidence: 0.55,
  minTrackingConfidence: 0.55,

  pinchThreshold: 0.075,

  gestureHoldFrames: 3,
  gestureCooldownMs: 160,

  smoothing: 0.35,

  simulatedDemo: true
};

/* ============================================================
   DOM
============================================================ */

const video = document.getElementById("video");
const visionCanvas = document.getElementById("visionCanvas");
const visionCtx = visionCanvas.getContext("2d");

const fxCanvas = document.getElementById("fxCanvas");
const fxCtx = fxCanvas.getContext("2d");
const sphereFxCanvas = document.getElementById("sphereFxCanvas");
const sphereFxCtx = sphereFxCanvas.getContext("2d");

const startCameraButton = document.getElementById("startCamera");
const cameraButtonWrap = document.getElementById("cameraButtonWrap");

const cameraState = document.getElementById("cameraState");
const cameraStatus = document.getElementById("cameraStatus");

const visionStatus = document.getElementById("visionStatus");
const trackingStatus = document.getElementById("trackingStatus");
const gestureStatus = document.getElementById("gestureStatus");

const handCountEl = document.getElementById("handCount");
const gestureMini = document.getElementById("gestureMini");
const confidenceMini = document.getElementById("confidenceMini");
const fpsMini = document.getElementById("fpsMini");

const gestureName = document.getElementById("gestureName");
const gestureDescription = document.getElementById("gestureDescription");

const statusDot = document.getElementById("statusDot");
const topStatus = document.getElementById("topStatus");

const coreState = document.getElementById("coreState");
const systemCore = document.getElementById("systemCore");
const sphereStatus = document.getElementById("sphereStatus");

const cursor = document.getElementById("cursor");
const centerStage = document.getElementById("centerStage");

const toast = document.getElementById("toast");

/* ============================================================
   APPLICATION STATE
============================================================ */

const state = {
  initialized: false,
  cameraActive: false,
  handLandmarker: null,
  stream: null,

  running: false,
  demoMode: CONFIG.simulatedDemo,

  gesture: "NONE",
  confidence: 0,

  cursorX: 0,
  cursorY: 0,

  targetCursorX: 0,
  targetCursorY: 0,

  coreX: 50,
  coreY: 50,
  coreScale: 1,
  coreRotationX: 0,
  coreRotationY: 0,
  coreRotationZ: 0,
  previousTwistAngle: null,
  zoomHandY: null,
  sphereExploding: false,
  explosionParticles: [],

  lastGestureChange: 0,

  previousGesture: "NONE",
  stableGesture: "NONE",
  candidateGesture: "NONE",
  candidateFrames: 0,

  fps: 0,
  fpsFrames: 0,
  fpsStartTime: performance.now(),

  lastVideoTime: -1,

  particles: []
};

/* ============================================================
   PARTICLES
============================================================ */

function createParticles() {
  state.particles = [];

  for (let i = 0; i < 70; i++) {
    state.particles.push({
      x: Math.random(),
      y: Math.random(),
      size: 0.5 + Math.random() * 1.7,
      alpha: 0.1 + Math.random() * 0.35,
      speed: 0.00015 + Math.random() * 0.00045,
      phase: Math.random() * Math.PI * 2
    });
  }
}

createParticles();

/* ============================================================
   UTILITIES
============================================================ */

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function midpoint(a, b) {
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2
  };
}

function lerp(a, b, amount) {
  return a + (b - a) * amount;
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("visible");

  clearTimeout(showToast.timer);

  showToast.timer = setTimeout(() => {
    toast.classList.remove("visible");
  }, 1100);
}

/* ============================================================
   GESTURE METRICS
============================================================ */

function isFingerExtended(
  landmarks,
  tip,
  pip,
  wrist = 0
) {
  const tipDistance = distance(
    landmarks[tip],
    landmarks[wrist]
  );

  const pipDistance = distance(
    landmarks[pip],
    landmarks[wrist]
  );

  return tipDistance > pipDistance * 1.09;
}

function fingerStates(landmarks) {
  return {
    index: isFingerExtended(landmarks, 8, 6),
    middle: isFingerExtended(landmarks, 12, 10),
    ring: isFingerExtended(landmarks, 16, 14),
    pinky: isFingerExtended(landmarks, 20, 18)
  };
}

function isPinching(landmarks) {
  return (
    distance(landmarks[4], landmarks[8])
    < CONFIG.pinchThreshold
  );
}

function isZoomPinching(landmarks) {
  return (
    distance(landmarks[4], landmarks[12])
    < CONFIG.pinchThreshold
  );
}

function isFist(landmarks) {
  const f = fingerStates(landmarks);
  const palmCenter = midpoint(landmarks[0], landmarks[9]);
  const palmLength = distance(landmarks[0], landmarks[9]);

  return (
    !f.index &&
    !f.middle &&
    !f.ring &&
    !f.pinky &&
    distance(landmarks[4], palmCenter) < palmLength * 0.78
  );
}

function isPointingUp(landmarks) {
  const f = fingerStates(landmarks);
  const indexTip = landmarks[8];
  const indexPip = landmarks[6];
  const dy = indexPip.y - indexTip.y;
  const dx = Math.abs(indexTip.x - indexPip.x);

  return (
    f.index &&
    !f.middle &&
    !f.ring &&
    !f.pinky &&
    dy > 0.045 &&
    dx < dy * 0.85
  );
}

/* ============================================================
   GESTURE CLASSIFICATION
============================================================ */

function classifyStaticGesture(landmarks) {

  if (!landmarks) {
    return {
      gesture: "NONE",
      confidence: 0
    };
  }

  const fingers = fingerStates(landmarks);
  const fistPose = isFist(landmarks);

  if (isZoomPinching(landmarks) && !fistPose) {
    return { gesture: "ZOOM PINCH", confidence: 0.92 };
  }

  if (isPinching(landmarks) && !fistPose) {
    return {
      gesture: "MOVE PINCH",
      confidence: 0.94
    };
  }

  if (fistPose) {
    return { gesture: "FIST", confidence: 0.88 };
  }

  if (isPointingUp(landmarks)) {
    return { gesture: "POINT UP", confidence: 0.9 };
  }

  return {
    gesture: "NONE",
    confidence: 0.35
  };
}

/* ============================================================
   STABLE GESTURE STATE MACHINE
============================================================ */

function updateStableGesture(candidate, confidence) {

  if (
    performance.now() - state.lastGestureChange <
    CONFIG.gestureCooldownMs
  ) {
    return;
  }

  if (candidate === state.candidateGesture) {
    state.candidateFrames++;
  } else {
    state.candidateGesture = candidate;
    state.candidateFrames = 1;
  }

  if (
    state.candidateFrames >=
    CONFIG.gestureHoldFrames
  ) {

    if (
      candidate !== state.stableGesture
    ) {
      state.previousGesture =
        state.stableGesture;

      state.stableGesture = candidate;
      state.gesture = candidate;
      state.confidence = confidence;

      state.lastGestureChange =
        performance.now();

      handleGestureTransition(
        candidate,
        confidence
      );
    } else {
      state.confidence =
        lerp(
          state.confidence,
          confidence,
          .25
        );
    }
  }
}

/* ============================================================
   GESTURE ACTIONS
============================================================ */

function handleGestureTransition(
  gesture,
  confidence
) {

  gestureName.textContent = gesture;
  gestureMini.textContent = gesture;
  confidenceMini.textContent =
    `${Math.round(confidence * 100)}%`;

  if (gesture === "MOVE PINCH") {
    cursor.classList.add("active", "pinch");
    coreState.textContent = "POSITION LINKED";
    gestureDescription.textContent =
      "Thumb and index pinched — move your hand to carry the sphere.";
  } else if (gesture === "ZOOM PINCH") {
    cursor.classList.add("active", "pinch");
    coreState.textContent = "SCALE LINKED";
    gestureDescription.textContent =
      "Thumb and middle finger pinched — move your hand up or down to zoom.";
  } else if (gesture === "POINT UP") {
    cursor.classList.add("active");
    coreState.textContent = "ROTATION LINKED";
    gestureDescription.textContent =
      "Point your index upward and twist your wrist; the sphere follows and rotates.";
  } else if (gesture === "FIST") {
    cursor.classList.remove("active", "pinch");
    coreState.textContent = "ENERGY DISCHARGE";
    gestureDescription.textContent =
      "Fist detected — sphere disintegration sequence initiated.";
    triggerSphereExplosion();
  } else {
    cursor.classList.remove("active", "pinch");
    if (!state.sphereExploding) coreState.textContent = "SPHERE READY";
    gestureDescription.textContent =
      "Use the gesture guide to move, rotate, zoom, or burst the sphere.";
  }
}

/* ============================================================
   GESTURE RELEASE
============================================================ */

function checkGestureRelease(currentGesture) {
  if (!["MOVE PINCH", "ZOOM PINCH", "POINT UP"].includes(currentGesture)) {
    cursor.classList.remove("active", "pinch");
  }
}

function wrapAngleDelta(delta) {
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  return delta;
}

/* ============================================================
   CAMERA INITIALIZATION
============================================================ */

async function initializeCamera() {

  unlockAudio();

  if (!navigator.mediaDevices?.getUserMedia) {
    showToast("CAMERA API NOT AVAILABLE");
    return;
  }

  try {

    startCameraButton.disabled = true;
    startCameraButton.textContent =
      "REQUESTING ACCESS...";

    state.stream =
      await navigator.mediaDevices.getUserMedia({
        video: {
          width: {
            ideal: 1280
          },
          height: {
            ideal: 720
          },
          facingMode: "user"
        },
        audio: false
      });

    video.srcObject = state.stream;

    await video.play();

    state.cameraActive = true;

    cameraButtonWrap.style.display =
      "none";

    cameraState.textContent =
      "ONLINE";

    cameraStatus.textContent =
      "ONLINE";

    topStatus.textContent =
      "CAMERA READY";

    showToast("CAMERA CONNECTED");

    resizeCanvases();

    await initializeVision();

  } catch (error) {

    console.error(error);

    cameraStatus.textContent =
      "DENIED";

    cameraState.textContent =
      "ACCESS DENIED";

    topStatus.textContent =
      "CAMERA ACCESS REQUIRED";

    startCameraButton.disabled = false;
    startCameraButton.textContent =
      "RETRY CAMERA";

    showToast("CAMERA ACCESS FAILED");
  }
}

startCameraButton.addEventListener(
  "click",
  initializeCamera
);

/* ============================================================
   MEDIAPIPE INITIALIZATION
============================================================ */

async function initializeVision() {

  try {

    showToast("LOADING VISION ENGINE...");

    const vision =
      await FilesetResolver.forVisionTasks(
        CONFIG.WASM_URL
      );

    state.handLandmarker =
      await HandLandmarker.createFromOptions(
        vision,
        {
          baseOptions: {
            modelAssetPath:
              CONFIG.MODEL_URL,
            delegate: "GPU"
          },

          numHands: CONFIG.maxHands,

          minHandDetectionConfidence:
            CONFIG.minDetectionConfidence,

          minHandPresenceConfidence:
            CONFIG.minPresenceConfidence,

          minTrackingConfidence:
            CONFIG.minTrackingConfidence,

          runningMode: "VIDEO"
        }
      );

    state.initialized = true;

    visionStatus.textContent =
      "ONLINE";

    gestureStatus.textContent =
      "READY";

    trackingStatus.textContent =
      "WAITING";

    topStatus.textContent =
      "VISION ENGINE ONLINE";

    statusDot.classList.add("online");

    coreState.textContent =
      "SPHERE READY";

    showToast("VISION ENGINE ONLINE");

    state.running = true;

    requestAnimationFrame(processVideo);

  } catch (error) {

    console.error(error);

    visionStatus.textContent =
      "ERROR";

    gestureStatus.textContent =
      "ERROR";

    topStatus.textContent =
      "VISION ENGINE ERROR";

    showToast(
      "FAILED TO INITIALIZE VISION"
    );
  }
}

/* ============================================================
   CANVAS
============================================================ */

function resizeCanvases() {

  const rect =
    video.getBoundingClientRect();

  const dpr =
    window.devicePixelRatio || 1;

  visionCanvas.width =
    Math.max(1, rect.width * dpr);

  visionCanvas.height =
    Math.max(1, rect.height * dpr);

  fxCanvas.width =
    Math.max(1, rect.width * dpr);

  fxCanvas.height =
    Math.max(1, rect.height * dpr);

  const stageRect = centerStage.getBoundingClientRect();
  sphereFxCanvas.width = Math.max(1, stageRect.width * dpr);
  sphereFxCanvas.height = Math.max(1, stageRect.height * dpr);

  visionCtx.setTransform(
    dpr,
    0,
    0,
    dpr,
    0,
    0
  );

  fxCtx.setTransform(
    dpr,
    0,
    0,
    dpr,
    0,
    0
  );

  sphereFxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

window.addEventListener(
  "resize",
  resizeCanvases
);

/* ============================================================
   DRAW HANDS
============================================================ */

const HAND_CONNECTIONS = [
  [0,1],
  [1,2],
  [2,3],
  [3,4],

  [0,5],
  [5,6],
  [6,7],
  [7,8],

  [5,9],
  [9,10],
  [10,11],
  [11,12],

  [9,13],
  [13,14],
  [14,15],
  [15,16],

  [13,17],
  [17,18],
  [18,19],
  [19,20],

  [0,17]
];

function drawHand(
  landmarks,
  width,
  height
) {

  visionCtx.save();

  visionCtx.lineWidth = 1.25;
  visionCtx.strokeStyle =
    "rgba(88,166,255,.76)";
  visionCtx.shadowColor =
    "rgba(88,166,255,.64)";
  visionCtx.shadowBlur = 8;

  for (
    const [a, b]
    of HAND_CONNECTIONS
  ) {

    const p1 = landmarks[a];
    const p2 = landmarks[b];

    visionCtx.beginPath();

    visionCtx.moveTo(
      p1.x * width,
      p1.y * height
    );

    visionCtx.lineTo(
      p2.x * width,
      p2.y * height
    );

    visionCtx.stroke();
  }

  visionCtx.shadowBlur = 14;

  for (let i = 0; i < landmarks.length; i++) {

    const point =
      landmarks[i];

    const x =
      point.x * width;

    const y =
      point.y * height;

    const radius =
      [4, 8, 12, 16, 20].includes(i)
        ? 3.2
        : 2.1;

    visionCtx.beginPath();

    visionCtx.arc(
      x,
      y,
      radius,
      0,
      Math.PI * 2
    );

    visionCtx.fillStyle =
      [4,8].includes(i)
        ? "rgba(255,90,105,.98)"
        : "rgba(88,166,255,.98)";

    visionCtx.fill();
  }

  /* Pinch indicator */

  const thumb = landmarks[4];
  const index = landmarks[8];

  const pinchDist =
    distance(thumb, index);

  if (
    pinchDist <
    CONFIG.pinchThreshold * 1.5
  ) {

    const mid =
      midpoint(thumb, index);

    visionCtx.beginPath();

    visionCtx.arc(
      mid.x * width,
      mid.y * height,
      11,
      0,
      Math.PI * 2
    );

    visionCtx.strokeStyle =
      "rgba(255,90,105,.75)";

    visionCtx.lineWidth = 1;

    visionCtx.stroke();
  }

  visionCtx.restore();
}

/* ============================================================
   HAND POSITION
============================================================ */

function getHandCenter(landmarks) {

  let x = 0;
  let y = 0;

  for (const p of landmarks) {
    x += p.x;
    y += p.y;
  }

  return {
    x: x / landmarks.length,
    y: y / landmarks.length
  };
}

/* ============================================================
   SPHERE TRANSFORMS AND GESTURE INTERACTIONS
============================================================ */

function updateCursorFromPoint(point) {
  const rect = centerStage.getBoundingClientRect();
  state.cursorX = (1 - point.x) * rect.width;
  state.cursorY = point.y * rect.height;
  cursor.style.left = `${state.cursorX}px`;
  cursor.style.top = `${state.cursorY}px`;
}

function moveSphereToPoint(point) {
  const x = clamp((1 - point.x) * 100, 15, 85);
  const y = clamp(point.y * 100, 19, 79);

  state.coreX = lerp(state.coreX, x, CONFIG.smoothing);
  state.coreY = lerp(state.coreY, y, CONFIG.smoothing);
  systemCore.style.left = `${state.coreX}%`;
  systemCore.style.top = `${state.coreY}%`;
}

function updateSphereTransform() {
  systemCore.style.transform =
    `translate(-50%, -50%) rotateX(${state.coreRotationX}deg) rotateY(${state.coreRotationY}deg) rotateZ(${state.coreRotationZ}deg) scale(${state.coreScale})`;
}

function handleIndexPinch(landmarks) {
  const pinchCenter = midpoint(landmarks[4], landmarks[8]);
  updateCursorFromPoint(pinchCenter);
  moveSphereToPoint(pinchCenter);
}

function handleZoomPinch(landmarks) {
  const handY = getHandCenter(landmarks).y;
  if (state.zoomHandY !== null) {
    const verticalDrag = state.zoomHandY - handY;
    state.coreScale = clamp(state.coreScale + verticalDrag * 3.2, 0.48, 2.15);
  }
  state.zoomHandY = handY;
  updateSphereTransform();
}

function handlePointUp(landmarks) {
  const wrist = landmarks[0];
  const middleMcp = landmarks[9];
  const twistAngle = Math.atan2(
    middleMcp.y - wrist.y,
    wrist.x - middleMcp.x
  );

  if (state.previousTwistAngle !== null) {
    const twist = wrapAngleDelta(twistAngle - state.previousTwistAngle);
    state.coreRotationZ += twist * 180 / Math.PI;
    state.coreRotationX = clamp(state.coreRotationX + twist * 35, -45, 45);
    state.coreRotationY = clamp(state.coreRotationY - twist * 35, -45, 45);
  }

  state.previousTwistAngle = twistAngle;
  updateCursorFromPoint(landmarks[8]);
  moveSphereToPoint(landmarks[8]);
  updateSphereTransform();
}

let audioContext = null;

function unlockAudio() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return;
  audioContext ||= new AudioContextClass();
  if (audioContext.state === "suspended") audioContext.resume();
}

function playExplosionSound() {
  if (!audioContext) unlockAudio();
  if (!audioContext) return;

  const now = audioContext.currentTime;
  const master = audioContext.createGain();
  master.gain.setValueAtTime(0.0001, now);
  master.gain.exponentialRampToValueAtTime(0.42, now + 0.025);
  master.gain.exponentialRampToValueAtTime(0.0001, now + 1.25);
  master.connect(audioContext.destination);

  const boom = audioContext.createOscillator();
  const boomGain = audioContext.createGain();
  boom.type = "sine";
  boom.frequency.setValueAtTime(115, now);
  boom.frequency.exponentialRampToValueAtTime(32, now + 0.55);
  boomGain.gain.setValueAtTime(0.9, now);
  boomGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.75);
  boom.connect(boomGain).connect(master);
  boom.start(now);
  boom.stop(now + 0.8);

  const buffer = audioContext.createBuffer(1, audioContext.sampleRate, audioContext.sampleRate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < channel.length; i++) {
    channel[i] = (Math.random() * 2 - 1) * (1 - i / channel.length);
  }
  const noise = audioContext.createBufferSource();
  const filter = audioContext.createBiquadFilter();
  const noiseGain = audioContext.createGain();
  noise.buffer = buffer;
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(2400, now);
  filter.frequency.exponentialRampToValueAtTime(180, now + 0.7);
  noiseGain.gain.setValueAtTime(0.65, now);
  noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.85);
  noise.connect(filter).connect(noiseGain).connect(master);
  noise.start(now);
  noise.stop(now + 0.9);
}

function createExplosion(centerX, centerY) {
  const now = performance.now();
  state.explosionParticles = [];
  for (let i = 0; i < 150; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 90 + Math.random() * 520;
    state.explosionParticles.push({
      x: centerX,
      y: centerY,
      previousX: centerX,
      previousY: centerY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: 1 + Math.random() * 3.5,
      hue: Math.random() < 0.5 ? 205 + Math.random() * 25 : 345 + Math.random() * 20,
      life: 0.55 + Math.random() * 0.95,
      age: 0,
      born: now
    });
  }
  state.explosionStarted = now;
  requestAnimationFrame(renderExplosion);
}

function renderExplosion(timestamp) {
  const ctx = sphereFxCtx;
  const width = sphereFxCanvas.clientWidth;
  const height = sphereFxCanvas.clientHeight;
  const elapsed = Math.min((timestamp - state.explosionStarted) / 1000, 2);
  const dt = 1 / 60;

  ctx.clearRect(0, 0, width, height);
  ctx.globalCompositeOperation = "lighter";

  const burstRadius = elapsed * Math.min(width, height) * 1.15;
  const ringAlpha = Math.max(0, 1 - elapsed / 0.72);
  if (ringAlpha > 0) {
    ctx.beginPath();
    ctx.arc(state.explosionX, state.explosionY, burstRadius, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(255, 110, 125, ${ringAlpha})`;
    ctx.lineWidth = 2 + ringAlpha * 8;
    ctx.shadowBlur = 28;
    ctx.shadowColor = "#ff4d5e";
    ctx.stroke();
  }

  state.explosionParticles = state.explosionParticles.filter(particle => {
    particle.age += dt;
    particle.previousX = particle.x;
    particle.previousY = particle.y;
    particle.x += particle.vx * dt;
    particle.y += particle.vy * dt;
    particle.vx *= 0.985;
    particle.vy = particle.vy * 0.985 + 28 * dt;
    const alpha = Math.max(0, 1 - particle.age / particle.life);

    ctx.beginPath();
    ctx.moveTo(particle.previousX, particle.previousY);
    ctx.lineTo(particle.x, particle.y);
    ctx.strokeStyle = `hsla(${particle.hue}, 100%, 72%, ${alpha})`;
    ctx.lineWidth = particle.size * alpha;
    ctx.shadowBlur = 12;
    ctx.shadowColor = `hsl(${particle.hue}, 100%, 65%)`;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(particle.x, particle.y, particle.size * alpha, 0, Math.PI * 2);
    ctx.fillStyle = `hsla(${particle.hue}, 100%, 82%, ${alpha})`;
    ctx.fill();
    return particle.age < particle.life;
  });

  ctx.globalCompositeOperation = "source-over";
  ctx.shadowBlur = 0;

  if (elapsed < 1.7 || state.explosionParticles.length) {
    requestAnimationFrame(renderExplosion);
  } else {
    ctx.clearRect(0, 0, width, height);
  }
}

function triggerSphereExplosion() {
  if (state.sphereExploding) return;

  state.sphereExploding = true;
  state.zoomHandY = null;
  state.previousTwistAngle = null;
  state.explosionX = centerStage.clientWidth * state.coreX / 100;
  state.explosionY = centerStage.clientHeight * state.coreY / 100;
  systemCore.classList.remove("reappearing");
  systemCore.classList.add("exploding");
  coreState.textContent = "ENERGY DISCHARGE";
  sphereStatus.textContent = "SPHERE DISINTEGRATING";
  showToast("ENERGY DISCHARGE");
  createExplosion(state.explosionX, state.explosionY);
  playExplosionSound();

  setTimeout(() => {
    systemCore.classList.remove("exploding");
    systemCore.classList.add("reappearing");
    coreState.textContent = "SPHERE RESTORED";
    sphereStatus.textContent = "SPHERE RESTORED";
    state.sphereExploding = false;
    setTimeout(() => systemCore.classList.remove("reappearing"), 760);
  }, 2000);
}

/* ============================================================
   VIDEO PROCESSING
============================================================ */

async function processVideo() {

  if (
    !state.running ||
    !state.handLandmarker ||
    video.readyState < 2
  ) {
    requestAnimationFrame(processVideo);
    return;
  }

  const currentTime =
    video.currentTime;

  if (
    currentTime ===
    state.lastVideoTime
  ) {
    requestAnimationFrame(processVideo);
    return;
  }

  state.lastVideoTime =
    currentTime;

  updateFPS();

  try {

    const timestamp =
      performance.now();

    const result =
      state.handLandmarker.detectForVideo(
        video,
        timestamp
      );

    resizeCanvases();

    visionCtx.clearRect(
      0,
      0,
      visionCanvas.clientWidth,
      visionCanvas.clientHeight
    );

    const landmarksList =
      result.landmarks || [];

    handCountEl.textContent =
      landmarksList.length;

    if (
      landmarksList.length === 0
    ) {

      trackingStatus.textContent =
        "SEARCHING";

      cameraState.textContent =
        "SEARCHING";

      handCountEl.textContent = "0";

      state.previousTwistAngle = null;
      state.zoomHandY = null;

      updateStableGesture(
        "NONE",
        0
      );

      renderEffects([]);

    } else {

      trackingStatus.textContent =
        "ACTIVE";

      cameraState.textContent =
        "TRACKING";

      const width =
        visionCanvas.clientWidth;

      const height =
        visionCanvas.clientHeight;

      for (
        const landmarks
        of landmarksList
      ) {
        drawHand(
          landmarks,
          width,
          height
        );
      }

      const primary =
        landmarksList[0];

      const staticGesture =
        classifyStaticGesture(primary);

      const currentGesture = staticGesture.gesture;

      updateStableGesture(
        currentGesture,
        staticGesture.confidence
      );

      checkGestureRelease(
        currentGesture
      );

      if (!state.sphereExploding) {
        if (currentGesture === "MOVE PINCH") {
          handleIndexPinch(primary);
        } else if (currentGesture === "ZOOM PINCH") {
          handleZoomPinch(primary);
        } else if (currentGesture === "POINT UP") {
          state.zoomHandY = null;
          handlePointUp(primary);
        } else {
          state.zoomHandY = null;
          state.previousTwistAngle = null;
        }
      }

      renderEffects(
        landmarksList
      );
    }

    updateTelemetry();

  } catch (error) {

    console.error(
      "Vision processing error:",
      error
    );
  }

  requestAnimationFrame(processVideo);
}

/* ============================================================
   FPS
============================================================ */

function updateFPS() {

  state.fpsFrames++;

  const now =
    performance.now();

  const elapsed =
    now - state.fpsStartTime;

  if (elapsed >= 1000) {

    state.fps =
      Math.round(
        state.fpsFrames *
        1000 /
        elapsed
      );

    state.fpsFrames = 0;
    state.fpsStartTime =
      now;

    fpsMini.textContent =
      state.fps;

  }
}

/* ============================================================
   TELEMETRY
============================================================ */

function updateTelemetry() {

  gestureMini.textContent =
    state.gesture;

  confidenceMini.textContent =
    `${Math.round(
      state.confidence * 100
    )}%`;

  if (
    state.gesture === "NONE"
  ) {
    gestureName.textContent =
      "NONE";
  }

}

/* ============================================================
   FX PARTICLES
============================================================ */

function renderEffects(
  landmarks
) {

  const width =
    fxCanvas.clientWidth;

  const height =
    fxCanvas.clientHeight;

  fxCtx.clearRect(
    0,
    0,
    width,
    height
  );

  /* Particles */

  for (
    const particle
    of state.particles
  ) {

    particle.y -=
      particle.speed;

    if (particle.y < 0) {
      particle.y = 1;
    }

    const pulse =
      .65 +
      Math.sin(
        performance.now() / 900 +
        particle.phase
      ) * .35;

    fxCtx.beginPath();

    fxCtx.arc(
      particle.x * width,
      particle.y * height,
      particle.size,
      0,
      Math.PI * 2
    );

    fxCtx.fillStyle =
      `rgba(88,166,255,${
        particle.alpha * pulse
      })`;

    fxCtx.fill();
  }

  /* Hand motion halo */

  if (
    landmarks.length
  ) {

    const center =
      getHandCenter(
        landmarks[0]
      );

    const x =
      (1 - center.x) * width;

    const y =
      center.y * height;

    const gradient =
      fxCtx.createRadialGradient(
        x,
        y,
        0,
        x,
        y,
        95
      );

    gradient.addColorStop(
      0,
      "rgba(88,166,255,.18)"
    );

    gradient.addColorStop(
      1,
      "rgba(88,166,255,0)"
    );

    fxCtx.fillStyle =
      gradient;

    fxCtx.beginPath();

    fxCtx.arc(
      x,
      y,
      95,
      0,
      Math.PI * 2
    );

    fxCtx.fill();
  }
}

/* ============================================================
   GESTURE DEMO SHORTCUTS
============================================================ */

document.addEventListener(
  "keydown",
  event => {

    const key =
      event.key;

    const demoGestures = {
      "1": "MOVE PINCH",
      "2": "ZOOM PINCH",
      "3": "POINT UP",
      "4": "FIST",
      "5": "NONE"
    };

    if (demoGestures[key]) simulateGesture(demoGestures[key]);

  }
);

/* ============================================================
   DEMO MODE
============================================================ */

function simulateGesture(
  gesture
) {

  state.gesture =
    gesture;

  state.confidence =
    gesture === "NONE"
      ? 0
      : .95;

  handleGestureTransition(
    gesture,
    state.confidence
  );

  updateTelemetry();
}

setInterval(() => {

  if (
    state.demoMode &&
    !state.cameraActive
  ) {

    /*
      Very subtle idle demo telemetry.
      Real camera mode takes over automatically.
    */

    state.fps =
      58 + Math.round(
        Math.random() * 3
      );

    fpsMini.textContent =
      state.fps;
  }

}, 1000);

/* ============================================================
   RESET WHEN TAB CLOSES
============================================================ */

window.addEventListener(
  "beforeunload",
  () => {

    if (state.stream) {

      state.stream
        .getTracks()
        .forEach(
          track =>
            track.stop()
        );
    }

    if (
      state.handLandmarker
    ) {

      try {
        state.handLandmarker.close();
      } catch {}
    }
  }
);

/* ============================================================
   INITIAL STATE
============================================================ */

cameraStatus.textContent =
  "STANDBY";

visionStatus.textContent =
  "OFFLINE";

trackingStatus.textContent =
  "IDLE";

gestureStatus.textContent =
  "READY";

topStatus.textContent =
  "SYSTEM STANDBY";

coreState.textContent =
  "AWAITING GESTURE";

renderEffects([]);

