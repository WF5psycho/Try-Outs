// Webcam + hand landmark detection. Everything runs in the browser: the
// model and its runtime are served from this site and no video leaves the page.

const WASM_PATH = new URL('../vendor/mediapipe/wasm', import.meta.url).href;
const MODEL_PATH = new URL('../vendor/mediapipe/hand_landmarker.task', import.meta.url).href;
const FACE_MODEL_PATH = new URL('../vendor/mediapipe/face_landmarker.task', import.meta.url).href;

export class HandTracker {
  constructor(video) {
    this.video = video;
    this.landmarker = null;
    this.lastVideoTime = -1;
    this.lastResult = [];
    this.delegate = null;
    this.faceLandmarker = null;
    this.lastFace = null;
    this.faceFrame = 0;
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
    const { FilesetResolver, HandLandmarker, FaceLandmarker } = await import('@mediapipe/tasks-vision');
    const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);
    const options = (delegate) => ({
      baseOptions: { modelAssetPath: MODEL_PATH, delegate },
      runningMode: 'VIDEO',
      numHands: 2,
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

    // Face tracking steers the view. The game works without it, so a failure here is not fatal.
    onStatus('Loading head tracking…');
    try {
      this.faceLandmarker = await FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: FACE_MODEL_PATH, delegate: this.delegate },
        runningMode: 'VIDEO',
        numFaces: 1,
      });
    } catch (error) {
      console.warn('Head tracking unavailable; the view will not follow your gaze.', error);
    }
  }

  /**
   * Face landmarks for the current camera frame, or null when no face is visible.
   * Runs on every second camera frame: a head moves slowly compared with a hand.
   */
  detectFace(nowMs) {
    if (!this.faceLandmarker || this.video.readyState < 2) return null;
    if (this.video.currentTime !== this.lastFaceTime) {
      this.lastFaceTime = this.video.currentTime;
      if (this.faceFrame++ % 2 === 0) {
        const faces = this.faceLandmarker.detectForVideo(this.video, nowMs).faceLandmarks;
        this.lastFace = faces && faces.length ? faces[0] : null;
      }
    }
    return this.lastFace;
  }

  /**
   * Landmark sets for the hands in the current camera frame (none, one or two).
   * Detection only runs when the camera has delivered a new frame.
   */
  detect(nowMs) {
    if (!this.landmarker || this.video.readyState < 2) return [];
    if (this.video.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = this.video.currentTime;
      this.lastResult = this.landmarker.detectForVideo(this.video, nowMs).landmarks || [];
    }
    return this.lastResult;
  }

  stop() {
    const stream = this.video.srcObject;
    if (stream) for (const track of stream.getTracks()) track.stop();
    this.video.srcObject = null;
    this.landmarker?.close();
    this.landmarker = null;
    this.lastResult = [];
    this.faceLandmarker?.close();
    this.faceLandmarker = null;
    this.lastFace = null;
  }
}
