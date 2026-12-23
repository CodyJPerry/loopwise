import { ImageResponse } from "next/og";
import { brandMarkSvg } from "@/lib/brand";

// Home screen icon for iOS and iPadOS, which ignore SVG favicons.
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  const src = `data:image/svg+xml;utf8,${encodeURIComponent(brandMarkSvg({ square: true }))}`;
  return new ImageResponse(
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} width={size.width} height={size.height} alt="" />,
    size,
  );
}
