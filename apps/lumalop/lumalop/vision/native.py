"""Local, single-image Apple Vision landmark and person-matte worker.

Read a small upright JPEG/PNG from stdin, write one JSON response to stdout.
Uses only Python's standard library and the macOS public system frameworks.
The process boundary isolates Vision lifetime and releases its inference cache.
"""
import base64
import ctypes as c
import functools
import json
import math
import platform
import struct
import sys
import zlib


PTR = c.c_void_p
UINT = c.c_ulong
LIMIT_BYTES = 6 * 1024 * 1024


def dimensions(blob):
    if blob.startswith(b"\x89PNG\r\n\x1a\n") and blob[12:16] == b"IHDR":
        return struct.unpack_from(">II", blob, 16)
    if blob[:2] != b"\xff\xd8":
        raise ValueError("仅支持 JPEG 或 PNG 图像。")
    offset = 2
    while offset + 4 <= len(blob):
        if blob[offset] != 255:
            raise ValueError("JPEG 文件无效。")
        while offset < len(blob) and blob[offset] == 255:
            offset += 1
        marker = blob[offset]
        offset += 1
        if marker in (0xDA, 0xD9):
            break
        if marker in (0x01, *range(0xD0, 0xD8)):
            continue
        size = struct.unpack_from(">H", blob, offset)[0]
        if size < 2 or offset + size > len(blob):
            break
        if marker in (0xC0, 0xC1, 0xC2):
            height, width = struct.unpack_from(">HH", blob, offset + 3)
            return width, height
        offset += size
    raise ValueError("无法读取图像尺寸。")


def framework(name):
    return c.CDLL(f"/System/Library/Frameworks/{name}.framework/{name}")


def native_function(lib, name, result, *args):
    fn = getattr(lib, name)
    fn.restype, fn.argtypes = result, args
    return fn


class Box(c.Structure):
    _fields_ = [(k, c.c_double) for k in ("x", "y", "w", "h")]


class CGPoint(c.Structure):
    _fields_ = [("x", c.c_double), ("y", c.c_double)]


class AppleVision:
    def __init__(self):
        if platform.system() != "Darwin" or platform.machine() != "arm64":
            raise RuntimeError("自动人像定位需要 Apple 芯片 Mac。可使用手绘蒙版。")
        framework("Foundation")
        framework("Vision")
        self.cv = framework("CoreVideo")
        self.objc = c.CDLL("/usr/lib/libobjc.A.dylib")
        self.get_class = native_function(self.objc, "objc_getClass", PTR, c.c_char_p)
        self.selector = native_function(self.objc, "sel_registerName", PTR, c.c_char_p)
        self.address = c.cast(self.objc.objc_msgSend, PTR).value

    @functools.lru_cache(maxsize=128)
    def method(self, name, result, types):
        return c.CFUNCTYPE(result, PTR, PTR, *types)(self.address), self.selector(name.encode())

    def call(self, target, name, result=PTR, types=(), args=()):
        fn, selector = self.method(name, result, types)
        return fn(target, selector, *args)

    def new(self, name):
        cls = self.get_class(name.encode())
        return self.call(self.call(cls, "alloc"), "init") if cls else None

    def run_request(self, handler, request):
        arr = self.call(self.get_class(b"NSArray"), "arrayWithObject:", PTR, (PTR,), (request,))
        err = PTR()
        ok = self.call(handler, "performRequests:error:", c.c_bool, (PTR, c.POINTER(PTR)), (arr, c.byref(err)))
        if not ok and err.value:
            message = self.call(self.call(err, "localizedDescription"), "UTF8String", c.c_char_p)
            print("Vision:", message.decode("utf-8", "replace"), file=sys.stderr)
        return ok

    def read_face(self, observation):
        confidence = self.call(observation, "confidence", c.c_float)
        box = self.call(observation, "boundingBox", Box)
        markers = self.call(observation, "landmarks")
        if not markers or confidence < 0.40 or box.w <= 0 or box.h <= 0:
            return None
        groups = {}
        for key in ("faceContour", "leftEye", "rightEye", "leftEyebrow", "rightEyebrow",
                    "nose", "outerLips", "innerLips", "medianLine"):
            region = self.call(markers, key)
            if not region:
                continue
            count = self.call(region, "pointCount", UINT)
            points = self.call(region, "normalizedPoints", c.POINTER(CGPoint))
            if points and 0 < count <= 128:
                values = [(box.x + points[i].x * box.w, 1 - box.y - points[i].y * box.h) for i in range(count)]
                if all(math.isfinite(x) and math.isfinite(y) and -.1 <= x <= 1.1 and -.1 <= y <= 1.1 for x,y in values):
                    groups[key] = [[round(x, 6), round(y, 6)] for x,y in values]
        return {"bbox": {"x": box.x, "y": 1 - box.y - box.h, "w": box.w, "h": box.h},
                "points": groups, "confidence": round(confidence, 4)}

    def matte_png(self, pixel_buffer):
        def cv(name, result, *types):
            return native_function(self.cv, "CVPixelBuffer" + name, result, PTR, *types)
        width = cv("GetWidth", UINT)(pixel_buffer)
        height = cv("GetHeight", UINT)(pixel_buffer)
        if not (0 < width <= 4096 and 0 < height <= 4096):
            return None
        if cv("LockBaseAddress", c.c_int, UINT)(pixel_buffer, 1) != 0:
            return None
        try:
            ptr = cv("GetBaseAddress", PTR)(pixel_buffer)
            stride = cv("GetBytesPerRow", UINT)(pixel_buffer)
            if not ptr or stride < width:
                return None
            rows = [b"\0" + c.string_at(ptr + stride * y, width) for y in range(height)]
        finally:
            cv("UnlockBaseAddress", c.c_int, UINT)(pixel_buffer, 1)
        def chunk(tag, data):
            payload = tag + data
            return struct.pack(">I", len(data)) + payload + struct.pack(">I", zlib.crc32(payload))
        png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0))
        png += chunk(b"IDAT", zlib.compress(b"".join(rows), 3)) + chunk(b"IEND", b"")
        return "data:image/png;base64," + base64.b64encode(png).decode("ascii")

    def analyze(self, blob):
        pool = self.new("NSAutoreleasePool")
        data = self.call(self.get_class(b"NSData"), "dataWithBytes:length:", PTR,
                         (c.c_char_p, UINT), (blob, len(blob)))
        handler = self.call(self.call(self.get_class(b"VNImageRequestHandler"), "alloc"),
                            "initWithData:options:", PTR, (PTR, PTR),
                            (data, self.call(self.get_class(b"NSDictionary"), "dictionary")))
        landmarks = self.new("VNDetectFaceLandmarksRequest")
        if not self.run_request(handler, landmarks):
            raise RuntimeError("本机 Vision 未能完成人脸定位，可改用手绘蒙版。")
        observations = self.call(landmarks, "results")
        faces = []
        for i in range(min(self.call(observations, "count", UINT), 24)):
            face = self.read_face(self.call(observations, "objectAtIndex:", PTR, (UINT,), (i,)))
            if face:
                faces.append(face)
        faces.sort(key=lambda f: -f["bbox"]["w"] * f["bbox"]["h"])
        mask = None
        matte_request = self.new("VNGeneratePersonSegmentationRequest")
        if matte_request:
            self.call(matte_request, "setQualityLevel:", None, (UINT,), (1,))
            if self.run_request(handler, matte_request):
                obs = self.call(self.call(matte_request, "results"), "firstObject")
                if obs:
                    buf = self.call(obs, "pixelBuffer")
                    if buf:
                        mask = self.matte_png(buf)
        self.call(pool, "drain", None)
        return {"method": "apple-vision", "faces": faces, "personMask": mask}


def main():
    try:
        blob = sys.stdin.buffer.read(LIMIT_BYTES + 1)
        if len(blob) > LIMIT_BYTES:
            raise ValueError("分析图像超过 6 MiB。")
        width, height = dimensions(blob)
        if not (0 < width <= 2048 and 0 < height <= 2048 and width * height <= 3_000_000):
            raise ValueError("请将分析图缩小到 2048 像素以内。")
        print(json.dumps(AppleVision().analyze(blob), ensure_ascii=False, allow_nan=False))
    except (IndexError, ValueError, OSError, RuntimeError, struct.error):
        print(json.dumps({"error": "当前图像未能完成本机人像分析，请使用手绘蒙版。"}, ensure_ascii=False))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
