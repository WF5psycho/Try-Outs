// Webcam + hand landmark detection. Everything runs in the browser: the
// model and its runtime are served from this site and no video leaves the page.

const WASM_PATH = new URL('../vendor/mediapipe/wasm', import.meta.url).href;
const MODEL_PATH = new URL('../vendor/mediapipe/hand_landmarker.task', import.meta.url).href;

export class HandTracker {
  constructor(video) {
    this.video = video;
    this.landmarker = null;
    this.lastVideoTime = -1;
    this.lastResult = null;
    this.delegate = null;
  }

  get aspect() {
    return this.video.videoWidth && this.video.videoHeight ? this.video.videoWidth / this.video.videoHeight : 4 / 3;
  }

  /** Ask for the camera and load the model. Throws if either is unavailable. */
  async start(onStatus = () => {}) {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('This browser cannot open a camera here. Camera access needs HTTPS or localhost.');
    }
    onStatus('Waiting for camera permission…');
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 60 } },
      audio: false,
    });
    this.video.srcObject = stream;
    await this.video.play();

    onStatus('Loading hand tracking…');
    const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision');
    const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);
    const options = (delegate) => ({
      baseOptions: { modelAssetPath: MODEL_PATH, delegate },
      runningMode: 'VIDEO',
      numHands: 1,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    try {
      this.landmarker = await HandLandmarker.createFromOptions(fileset, options('GPU'));
      this.delegate = 'GPU';
    } catch (error) {
      console.warn('GPU hand tracking unavailable, using CPU.', error);
      this.landmarker = await HandLandmarker.createFromOptions(fileset, options('CPU'));
      this.delegate = 'CPU';
    }
  }

  /**
   * Landmarks for the current camera frame, or null when no hand is visible.
   * Detection only runs when the camera has delivered a new frame.
   */
  detect(nowMs) {
    if (!this.landmarker || this.video.readyState < 2) return null;
    if (this.video.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = this.video.currentTime;
      const result = this.landmarker.detectForVideo(this.video, nowMs);
      this.lastResult = result.landmarks && result.landmarks.length ? result.landmarks[0] : null;
    }
    return this.lastResult;
  }

  stop() {
    const stream = this.video.srcObject;
    if (stream) for (const track of stream.getTracks()) track.stop();
    this.video.srcObject = null;
    this.landmarker?.close();
    this.landmarker = null;
    this.lastResult = null;
  }
}
