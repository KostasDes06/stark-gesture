# StarkGesture

A holographic, hand-gesture-controlled sphere interface that runs entirely in the browser. Hand tracking uses [MediaPipe Tasks Vision](https://developers.google.com/mediapipe/solutions/vision/hand_landmarker). Camera frames are processed locally and never uploaded.

## Gestures

| Gesture | Action |
| --- | --- |
| Thumb + index pinch | Move the sphere |
| Point up + twist | Guide and rotate the sphere |
| Thumb + middle pinch (index raised) | Move up to zoom in, down to zoom out |
| Fist | Particle burst; the sphere re-forms after 2 seconds |

## Project structure

```
index.html   page markup
style.css    styles
script.js    gesture tracking and rendering (ES module)
```

## Running locally

`script.js` is an ES module, and browsers block modules loaded over `file://`. Serve the folder over HTTP instead of double-clicking `index.html`:

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

Camera access needs a secure context, which means `localhost` or HTTPS.

## Deploying

This is a static site, so it works on GitHub Pages as is: **Settings → Pages → Deploy from branch → `main` / root**.
