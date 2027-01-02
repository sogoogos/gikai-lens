// 使い方：mp4 <絵のフォルダ（order.txt と png）> <出力.mp4> <1秒のコマ数>
import AVFoundation
import CoreGraphics
import ImageIO
let a = CommandLine.arguments, dir = URL(fileURLWithPath: a[1]), out = URL(fileURLWithPath: a[2]), fps = Int32(a[3])!
let order = try! String(contentsOf: dir.appendingPathComponent("order.txt"), encoding: .utf8).split(separator: "\n").map(String.init)
func load(_ k: String) -> CGImage { let s = CGImageSourceCreateWithURL(dir.appendingPathComponent(k + ".png") as CFURL, nil)!; return CGImageSourceCreateImageAtIndex(s, 0, nil)! }
let first = load(order[0]), w = first.width, h = first.height
try? FileManager.default.removeItem(at: out)
let writer = try! AVAssetWriter(outputURL: out, fileType: .mp4); writer.shouldOptimizeForNetworkUse = true
let input = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: w, AVVideoHeightKey: h,
  AVVideoColorPropertiesKey: [AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2, AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2, AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2],
  AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 6_000_000, AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel, AVVideoExpectedSourceFrameRateKey: fps, AVVideoMaxKeyFrameIntervalKey: fps * 2]])
let ad = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: w, kCVPixelBufferHeightKey as String: h])
writer.add(input); writer.startWriting(); writer.startSession(atSourceTime: .zero)
var key = "", buf: CVPixelBuffer?
for (i, k) in order.enumerated() {
  if k != key || buf == nil { var b: CVPixelBuffer?; CVPixelBufferPoolCreatePixelBuffer(nil, ad.pixelBufferPool!, &b); CVPixelBufferLockBaseAddress(b!, [])
    let c = CGContext(data: CVPixelBufferGetBaseAddress(b!), width: w, height: h, bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(b!), space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
    c.draw(load(k), in: CGRect(x: 0, y: 0, width: w, height: h)); CVPixelBufferUnlockBaseAddress(b!, []); buf = b; key = k }
  while !input.isReadyForMoreMediaData { usleep(2000) }
  if !ad.append(buf!, withPresentationTime: CMTime(value: CMTimeValue(i), timescale: fps)) { print("失敗", writer.error as Any); exit(1) }
}
input.markAsFinished(); let sem = DispatchSemaphore(value: 0); writer.finishWriting { sem.signal() }; sem.wait()
print(writer.status == .completed ? "できた" : "失敗 \(String(describing: writer.error))", order.count, "コマ", w, "x", h)
