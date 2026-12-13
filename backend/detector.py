"""Find people in drone photos and video with the YOLO model, when it is installed."""
import base64
import os
import tempfile

MODEL_PATH = os.environ.get("POSEIDON_DETECTOR", os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "..", "models", "yolo", "yolo11s_stage2.pt"))
IMAGES = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}
VIDEOS = {".mp4", ".avi", ".mov", ".mkv", ".webm"}
MAX_BYTES = 50 * 1024 * 1024
MAX_FRAMES = 8
_model = None


def available():
    return os.path.exists(MODEL_PATH)


def _load():
    global _model
    if _model is None:
        from ultralytics import YOLO
        _model = YOLO(MODEL_PATH)
    return _model


def _read(data, ext):
    import cv2
    import numpy as np
    if ext in IMAGES:
        img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
        return [] if img is None else [(None, img)]
    fd, path = tempfile.mkstemp(suffix=ext)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        cap = cv2.VideoCapture(path)
        total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        fps = cap.get(cv2.CAP_PROP_FPS) or 25
        out = []
        for i in range(MAX_FRAMES):
            at = int(total * (i + 0.5) / MAX_FRAMES)
            cap.set(cv2.CAP_PROP_POS_FRAMES, at)
            ok, img = cap.read()
            if ok:
                out.append((round(at / fps, 1), img))
        cap.release()
        return out
    finally:
        os.remove(path)


def detect(data, filename, confidence=0.25, device="cpu"):
    """Return the checked frames with boxes as fractions of the image size."""
    import cv2
    ext = os.path.splitext(filename or "")[1].lower()
    if ext not in IMAGES | VIDEOS:
        raise ValueError("Use a JPG, PNG or WebP photo, or an MP4, MOV, AVI, MKV or WebM video.")
    frames = _read(data, ext)
    if not frames:
        raise ValueError("This file could not be read.")
    out = []
    for at, img in frames:
        r = _load().predict(img, conf=confidence, imgsz=960, verbose=False, device=device)[0]
        h, w = img.shape[:2]
        boxes = [{"confidence": round(float(b.conf), 2),
                  "box": [round(float(v) / s, 4) for v, s in zip(b.xyxy[0].tolist(), (w, h, w, h))]}
                 for b in r.boxes]
        k = min(1, 1280 / max(h, w))
        _, buf = cv2.imencode(".jpg", cv2.resize(img, None, fx=k, fy=k), [cv2.IMWRITE_JPEG_QUALITY, 85])
        out.append({"at_s": at, "width": w, "height": h, "people": boxes,
                    "image": "data:image/jpeg;base64," + base64.b64encode(buf).decode()})
    return out
