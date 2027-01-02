// 絵（PNG）を順に並べて、音のない H.264 の動画にする。main.ts が swiftc で作って使う（決定事項92）
// 使い方：encode <絵のフォルダ（order.txt と PNG）> <出力.mp4> <1秒のコマ数>
import AVFoundation
import CoreGraphics
import ImageIO

func fail(_ reason: String) -> Never {
  FileHandle.standardError.write(Data("動画にできない：\(reason)\n".utf8))
  exit(1)
}

let args = CommandLine.arguments
guard args.count == 4, let fps = Int32(args[3]) else { fail("引数が違う") }
let folder = URL(fileURLWithPath: args[1])
let out = URL(fileURLWithPath: args[2])
guard let text = try? String(contentsOf: folder.appendingPathComponent("order.txt"), encoding: .utf8)
else { fail("order.txt を読めない") }
let order = text.split(separator: "\n").map(String.init)

func load(_ name: String) -> CGImage {
  let url = folder.appendingPathComponent(name + ".png") as CFURL
  guard let source = CGImageSourceCreateWithURL(url, nil),
    let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
  else { fail("\(name).png を読めない") }
  return image
}

guard let firstName = order.first else { fail("コマがない") }
let first = load(firstName)
let (width, height) = (first.width, first.height)

let writer: AVAssetWriter
do { writer = try AVAssetWriter(outputURL: out, fileType: .mp4) } catch { fail("\(error)") }
writer.shouldOptimizeForNetworkUse = true
let input = AVAssetWriterInput(
  mediaType: .video,
  outputSettings: [
    AVVideoCodecKey: AVVideoCodecType.h264,
    AVVideoWidthKey: width,
    AVVideoHeightKey: height,
    AVVideoColorPropertiesKey: [
      AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
      AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
      AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
    ],
    AVVideoCompressionPropertiesKey: [
      AVVideoAverageBitRateKey: 6_000_000,
      AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
      AVVideoExpectedSourceFrameRateKey: fps,
      AVVideoMaxKeyFrameIntervalKey: fps * 2,
    ],
  ])
let adaptor = AVAssetWriterInputPixelBufferAdaptor(
  assetWriterInput: input,
  sourcePixelBufferAttributes: [
    kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
    kCVPixelBufferWidthKey as String: width,
    kCVPixelBufferHeightKey as String: height,
  ])
writer.add(input)
guard writer.startWriting() else { fail(String(describing: writer.error)) }
writer.startSession(atSourceTime: .zero)

func buffer(_ name: String) -> CVPixelBuffer {
  let image = load(name)
  guard image.width == width, image.height == height else { fail("\(name).png の大きさが違う") }
  var made: CVPixelBuffer?
  guard let pool = adaptor.pixelBufferPool,
    CVPixelBufferPoolCreatePixelBuffer(nil, pool, &made) == kCVReturnSuccess, let pixels = made
  else { fail("絵の置き場を作れない") }
  CVPixelBufferLockBaseAddress(pixels, [])
  defer { CVPixelBufferUnlockBaseAddress(pixels, []) }
  guard let space = CGColorSpace(name: CGColorSpace.sRGB),
    let context = CGContext(
      data: CVPixelBufferGetBaseAddress(pixels), width: width, height: height,
      bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(pixels), space: space,
      bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue
        | CGBitmapInfo.byteOrder32Little.rawValue)
  else { fail("絵を描けない") }
  context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
  return pixels
}

// 止まっているあいだは同じ絵が続くので、絵が変わったときだけ読む
var shown = (name: firstName, pixels: buffer(firstName))
for (i, name) in order.enumerated() {
  if name != shown.name { shown = (name, buffer(name)) }
  while !input.isReadyForMoreMediaData {
    if writer.status != .writing { fail(String(describing: writer.error)) }
    usleep(2000)
  }
  let time = CMTime(value: CMTimeValue(i), timescale: fps)
  if !adaptor.append(shown.pixels, withPresentationTime: time) {
    fail("\(i) コマめ：\(String(describing: writer.error))")
  }
}
input.markAsFinished()
let done = DispatchSemaphore(value: 0)
writer.finishWriting { done.signal() }
done.wait()
guard writer.status == .completed else { fail(String(describing: writer.error)) }
print("\(order.count)コマ・\(width)×\(height)")
