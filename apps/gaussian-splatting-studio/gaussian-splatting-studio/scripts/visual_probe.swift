import Foundation
import ImageIO
import Vision

struct FaceResult {
    let observation: VNFaceObservation
    let rotation: CGImagePropertyOrientation
    let center: CGPoint
    let up: CGVector?
    let area: CGFloat
    let symmetry: CGFloat?

    var rank: CGFloat {
        let pose = abs(CGFloat(observation.yaw?.doubleValue ?? .pi / 2))
        return (up == nil ? 0 : 2) + (symmetry ?? 0) + area - pose / .pi
    }
}

// Return native Vision coordinates to the EXIF-normalized source frame, with y up.
func sourcePoint(_ point: CGPoint, from rotation: CGImagePropertyOrientation) -> CGPoint {
    switch rotation {
    case .right: return CGPoint(x: 1 - point.y, y: point.x)
    case .down: return CGPoint(x: 1 - point.x, y: 1 - point.y)
    case .left: return CGPoint(x: point.y, y: 1 - point.x)
    default: return point
    }
}

func landmark(_ region: VNFaceLandmarkRegion2D?, in box: CGRect) -> CGPoint? {
    guard let points = region?.normalizedPoints, !points.isEmpty else { return nil }
    let count = CGFloat(points.count)
    let x = points.map(\.x).reduce(0, +) / count
    let y = points.map(\.y).reduce(0, +) / count
    return CGPoint(x: box.minX + box.width * x, y: box.minY + box.height * y)
}

func photoFaces(_ image: CGImage, rotation: CGImagePropertyOrientation) throws -> [FaceResult] {
    let request = VNDetectFaceLandmarksRequest()
    let handler = VNImageRequestHandler(cgImage: image, orientation: rotation)
    try handler.perform([request])
    return (request.results ?? []).map { face in
        let box = face.boundingBox
        let center = sourcePoint(CGPoint(x: box.midX, y: box.midY), from: rotation)
        var up: CGVector?
        var symmetry: CGFloat?
        if let landmarks = face.landmarks,
           let left = landmark(landmarks.leftEye, in: box),
           let right = landmark(landmarks.rightEye, in: box),
           let mouth = landmark(landmarks.outerLips, in: box) {
            let eyes = sourcePoint(CGPoint(x: (left.x + right.x) / 2, y: (left.y + right.y) / 2), from: rotation)
            let chinSide = sourcePoint(mouth, from: rotation)
            up = CGVector(dx: eyes.x - chinSide.x, dy: eyes.y - chinSide.y)
            if let nose = landmark(landmarks.nose, in: box) {
                let dx = right.x - left.x
                let dy = right.y - left.y
                let squared = dx * dx + dy * dy
                if squared > 1e-8 {
                    let projection = ((nose.x - left.x) * dx + (nose.y - left.y) * dy) / squared
                    symmetry = max(0, 1 - abs(1 - 2 * projection))
                }
            }
        }
        return FaceResult(observation: face, rotation: rotation, center: center, up: up,
                          area: box.width * box.height, symmetry: symmetry)
    }
}

func degrees(_ radians: NSNumber?) -> Double? {
    radians.map { $0.doubleValue * 180 / .pi }
}

func observe(_ path: String) throws -> [String: Any] {
    let url = URL(fileURLWithPath: path)
    let id = url.deletingPathExtension().lastPathComponent
    let thumbnailOptions: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceThumbnailMaxPixelSize: 960,
        kCGImageSourceCreateThumbnailWithTransform: true,
    ]
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
          let image = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbnailOptions as CFDictionary) else {
        return ["id": id, "state": "unreadable"]
    }
    let classify = VNClassifyImageRequest()
    let handler = VNImageRequestHandler(cgImage: image, orientation: .up)
    try handler.perform([classify])
    var result: [String: Any] = ["id": id, "state": "observed", "faces": 0]
    result["labels"] = (classify.results ?? []).prefix(12).map { label in
        ["label": label.identifier, "confidence": Double(label.confidence)] as [String: Any]
    }

    // Check right-angle alternatives when the stored pixels omit or misstate EXIF orientation.
    var faces = try photoFaces(image, rotation: .up)
    if !faces.contains(where: { $0.up != nil && $0.area >= 0.018 && ($0.symmetry ?? 0) >= 0.70 }) {
        for rotation: CGImagePropertyOrientation in [.right, .left, .down] {
            let alternatives = try photoFaces(image, rotation: rotation)
            if (alternatives.map(\.rank).max() ?? 0) > (faces.map(\.rank).max() ?? 0) { faces = alternatives }
        }
    }
    result["faces"] = faces.count
    if let face = faces.max(by: { $0.rank < $1.rank }) {
        result["center"] = [face.center.x, face.center.y]
        result["area"] = face.area
        result["eyesVisible"] = face.up != nil
        result["symmetry"] = face.symmetry
        result["yawDeg"] = degrees(face.observation.yaw)
        result["pitchDeg"] = degrees(face.observation.pitch)
        result["rollDeg"] = degrees(face.observation.roll)
        result["faceSource"] = "apple-vision"
        if let up = face.up { result["up2d"] = [up.dx, up.dy] }
    }
    return result
}

for path in CommandLine.arguments.dropFirst() {
    let result: [String: Any]
    do { result = try observe(path) }
    catch {
        result = ["id": URL(fileURLWithPath: path).deletingPathExtension().lastPathComponent, "state": "unavailable"]
    }
    if let data = try? JSONSerialization.data(withJSONObject: result, options: [.sortedKeys]) {
        print(String(decoding: data, as: UTF8.self))
        fflush(stdout)
    }
}
