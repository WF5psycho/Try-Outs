# Bundled third-party files

Copied unmodified from their npm packages, except that the trailing `sourceMappingURL` comment was removed from `rapier.mjs` and `vision_bundle.mjs` (the map files are not bundled).

| Folder | Package | Version | Licence |
| --- | --- | --- | --- |
| `three/` | `three` | 0.187.0 | MIT (`three/LICENSE`) |
| `three/addons/` | `three` (from `examples/jsm`: `GLTFLoader`, `BufferGeometryUtils`, `SkeletonUtils`) | 0.187.0 | MIT (`three/LICENSE`) |
| `rapier/` | `@dimforge/rapier3d-compat` | 0.21.0 | Apache-2.0 (`rapier/LICENSE`) |
| `mediapipe/` | `@mediapipe/tasks-vision` | 1.2.3 | Apache-2.0 |

`mediapipe/hand_landmarker.task` is Google's MediaPipe Hand Landmarker model (float16, version 1), downloaded from
`https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task` and distributed under Apache-2.0.

`mediapipe/face_landmarker.task` is Google's MediaPipe Face Landmarker model (float16, version 1), downloaded from
`https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task` and distributed under Apache-2.0.

To update a library, replace its files with the same paths from the new package version and update this table.
