"""App-private worker for optional CPU landmark detection and visual captions."""

import json
import math
import re
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory


# Output is reduced to a closed taxonomy. Generated captions never leave this local worker.
CAPTION_PROMPT = ('Describe only the main photographed object in one short sentence. '
                  'Name any distinctive visual features; state uncertain if unclear.')
CAPTION_TERMS = {
    'buddha-head': re.compile(r'^\s*(?:a\s+)?(?:buddha head(?: sculpture)?)[.!]?\s*$', re.I),
    'buddha': re.compile(r'^\s*(?:a\s+)?(?:buddha(?: statue| sculpture)?)[.!]?\s*$', re.I),
    'face-sculpture': re.compile(r'^\s*(?:a\s+)?(?:face sculpture|sculptured head|sculpture of a face)[.!]?\s*$', re.I),
    'bridge': re.compile(r'^\s*(?:a\s+)?(?:bridge|steel bridge|railway bridge|aerial bridge)[.!]?\s*$', re.I),
    'dice': re.compile(r'^\s*(?:a\s+)?(?:dice|die|single die|dice cube|six-sided die)[.!]?\s*$', re.I),
    'skull': re.compile(r'^\s*(?:a\s+)?(?:skull|human skull|skull sculpture|a model of a skull)[.!]?\s*$', re.I),
}


def inverse_rotation(x, y, turns):
    if turns == 1:
        return 1 - y, x
    if turns == 2:
        return 1 - x, 1 - y
    if turns == 3:
        return y, 1 - x
    return x, y


def landmark_candidate(face, width, height, turns, crop_bounds):
    left, top, scale = crop_bounds

    def location(x, y):
        horizontal, vertical = inverse_rotation(float(x / width), float(1 - y / height), turns)
        return [left + scale * horizontal, 1 - top - scale + scale * vertical]

    x, y, w, h, ax, ay, bx, by, nx, ny, mx, my, ox, oy, score = map(float, face)
    eye_x, eye_y = (ax + bx) / 2, (ay + by) / 2
    mouth_x, mouth_y = (mx + ox) / 2, (my + oy) / 2
    eye_distance = math.hypot(bx - ax, by - ay)
    face_area = w * h / width / height * scale**2
    center = location(x + w / 2, y + h / 2)
    if (score < .80 or face_area < .04 or not all(.20 <= coord <= .80 for coord in center)
            or eye_distance <= 1 or not .34 <= eye_distance / max(w, 1) <= .68
            or not eye_y < ny < mouth_y or abs(eye_x - mouth_x) / max(mouth_y - eye_y, 1) > .18):
        return None
    nose_fraction = ((nx - ax) * (bx - ax) + (ny - ay) * (by - ay)) / eye_distance**2
    symmetry = 1 - abs(1 - 2 * nose_fraction)
    ratio = (math.hypot(nx - eye_x, ny - eye_y) + math.hypot(nx - mouth_x, ny - mouth_y)) / max(
        math.hypot(eye_x - mouth_x, eye_y - mouth_y), 1)
    if symmetry < .77 or ratio > 1.10:
        return None
    eyes, mouth = location(eye_x, eye_y), location(mouth_x, mouth_y)
    shape = [location(u, v) for u in (x, x + w) for v in (y, y + h)]
    bounds = [max(0, min(point[axis] for point in shape)) for axis in (0, 1)]
    bounds += [min(1, max(point[axis] for point in shape)) for axis in (0, 1)]
    return {
        'center': center, 'area': face_area, 'faces': 1, 'eyesVisible': True, 'symmetry': symmetry,
        'up2d': [eyes[0] - mouth[0], eyes[1] - mouth[1]], 'faceSource': 'yunet',
        'landmarkScore': score, 'frontalEvidence': True,
        'landmarks': {'right-eye': location(ax, ay), 'left-eye': location(bx, by),
                      'nose': location(nx, ny), 'right-mouth': location(mx, my), 'left-mouth': location(ox, oy)},
        'faceBounds': bounds,
    }


def find_landmarks(photo, detector, np):
    width, height = photo.size
    candidates = []
    for scale, left, top in ((1, 0, 0), (.72, .14, .14)):
        crop = photo.crop((round(left * width), round(top * height), round((left + scale) * width),
                           round((top + scale) * height)))
        crop.thumbnail((640, 640))
        pixels = np.asarray(crop)[:, :, ::-1]
        for turns in range(4):
            rotated = np.ascontiguousarray(np.rot90(pixels, k=-turns))
            h, w = rotated.shape[:2]
            detector.setInputSize((w, h))
            _, faces = detector.detect(rotated)
            if faces is None or len(faces) != 1:
                continue
            candidate = landmark_candidate(faces[0], w, h, turns, (left, top, scale))
            if candidate is not None:
                candidates.append(candidate)
    return max(candidates, key=lambda value: value['landmarkScore'], default=None)


def visual_caption(runtime, photo_path):
    command = [str(runtime / 'llama' / 'llama-mtmd-cli'), '--offline', '-m',
               str(runtime / 'SmolVLM-256M-Instruct-Q8_0.gguf'), '--mmproj',
               str(runtime / 'mmproj-SmolVLM-256M-Instruct-Q8_0.gguf'), '--image', str(photo_path),
               '-p', CAPTION_PROMPT, '-ngl', '0', '--no-mmproj-offload', '-t', '3', '-c', '1024',
               '--temp', '0', '-n', '24', '--no-warmup']
    try:
        response = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
                                  encoding='utf-8', errors='replace', check=True, timeout=8)
    except (OSError, subprocess.SubprocessError):
        return None
    return next((key for key, pattern in CAPTION_TERMS.items() if pattern.fullmatch(response.stdout[:200])), None)


def observe(runtime, request):
    sys.path.insert(0, str(runtime / 'opencv'))
    import cv2
    import numpy as np
    from PIL import Image, ImageOps

    cv2.setNumThreads(2)
    detector = cv2.FaceDetectorYN.create(str(runtime / 'face_detection_yunet_2023mar.onnx'), '', (640, 640), .58, .3, 50)
    observations, captions = {}, {}
    inputs = request['paths']
    with TemporaryDirectory(prefix='gaussian-vision-images-') as temporary:
        for item in inputs:
            path = Path(item)
            with Image.open(path) as original:
                photo = ImageOps.exif_transpose(original).convert('RGB')
            photo.thumbnail((768, 768))
            if request['landmarks']:
                detection = find_landmarks(photo, detector, np)
                if detection is not None:
                    observations[path.stem] = detection
            if path.stem in request['captionIds']:
                w, h = photo.size
                crop = photo.crop((int(w * .09), int(h * .09), int(w * .91), int(h * .91)))
                crop.thumbnail((512, 512))
                sample = Path(temporary) / 'sample.jpg'
                crop.save(sample)
                caption = visual_caption(runtime, sample)
                if caption is not None:
                    captions[path.stem] = caption
    return {'observations': observations, 'captions': captions}


if __name__ == '__main__':
    payload = json.loads(Path(sys.argv[2]).read_bytes())
    print(json.dumps(observe(Path(sys.argv[1]), payload), allow_nan=False))
