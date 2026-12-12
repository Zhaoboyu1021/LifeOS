import AppKit
import Foundation
import Vision

guard CommandLine.arguments.count == 2 else {
    fputs("缺少图片路径\n", stderr)
    exit(2)
}

let url = URL(fileURLWithPath: CommandLine.arguments[1])
guard let image = NSImage(contentsOf: url) else {
    fputs("无法读取图片\n", stderr)
    exit(2)
}

var proposed = NSRect(origin: .zero, size: image.size)
guard let cgImage = image.cgImage(forProposedRect: &proposed, context: nil, hints: nil) else {
    fputs("无法读取图片\n", stderr)
    exit(2)
}

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = false
request.recognitionLanguages = ["zh-Hans", "en-US"]
let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
do {
    try handler.perform([request])
} catch {
    fputs("OCR 失败\n", stderr)
    exit(3)
}

let observations = request.results ?? []
if observations.isEmpty {
    fputs("没有识别出文字\n", stderr)
    exit(4)
}
for observation in observations {
    if let text = observation.topCandidates(1).first?.string {
        let box = observation.boundingBox
        let line = String(
            format: "%.5f\t%.5f\t%.5f\t%.5f\t%@",
            box.origin.x,
            box.origin.y,
            box.size.width,
            box.size.height,
            text
        )
        print(line)
    }
}
