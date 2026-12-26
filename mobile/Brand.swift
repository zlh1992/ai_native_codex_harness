// Run from the repository root with: swift mobile/Brand.swift
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

// A pair of folded brackets forms the H. The launcher masks the outer square.
func render(_ size: Int, _ file: String) {
    let rgb = CGColorSpace(name: CGColorSpace.sRGB)!
    let context = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8,
                            bytesPerRow: 0, space: rgb, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    let unit = CGFloat(size) / 1024
    context.scaleBy(x: unit, y: unit)
    func gradient(_ colors: [[CGFloat]], _ start: CGPoint, _ end: CGPoint) {
        let g = CGGradient(colorsSpace: rgb, colors: colors.map { CGColor(colorSpace: rgb, components: $0)! } as CFArray, locations: nil)!
        context.drawLinearGradient(g, start: start, end: end, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
    }
    gradient([[0.2,0.21,0.23,1], [0.085,0.093,0.1,1], [0.037,0.041,0.045,1]],
             CGPoint(x: 180,y: 990), CGPoint(x: 690,y: 0))
    for flipped in [false, true] {
        context.saveGState()
        if flipped { context.translateBy(x: 1024,y: 1024); context.scaleBy(x: -1, y: -1) }
        context.move(to: CGPoint(x: 229,y: 237))
        context.addLine(to: CGPoint(x: 229,y: 696))
        context.addQuadCurve(to: CGPoint(x: 258,y: 744), control: CGPoint(x: 229,y: 731))
        for (x,y) in [(367,801),(367,565),(546,565),(480,459),(367,459),(367,302),(247,228)] {
            context.addLine(to: CGPoint(x: x,y: y))
        }
        context.closePath()
        context.clip()
        gradient(flipped ? [[1,0.83,0.46,1],[0.86,0.55,0.18,1]] : [[1,0.91,0.65,1],[0.96,0.68,0.26,1]],
                 CGPoint(x: 270,y: 783), CGPoint(x: 450,y: 230))
        context.restoreGState()
    }
    let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: file) as CFURL, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(dest, context.makeImage()!, nil)
    precondition(CGImageDestinationFinalize(dest))
}
render(1024, "mobile/ios/Harness/Assets.xcassets/AppIcon.appiconset/AppIcon.png")
render(512, "mobile/android/app/src/main/res/drawable-nodpi/ic_launcher.png")
