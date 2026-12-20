import type { Metadata, Viewport } from "next";
import { PwaProvider } from "@/components/pwa-provider";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Rekap Dompi", template: "%s · Rekap Dompi" },
  description: "Catat uang, rekap sesuai ritmemu.",
  applicationName: "Rekap Dompi",
  appleWebApp: { capable: true, title: "Rekap Dompi", statusBarStyle: "default" },
  icons: {
    icon: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = { themeColor: "#155744", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="id"><body><PwaProvider>{children}</PwaProvider></body></html>;
}
