import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Rekap Dompi",
    short_name: "Rekap Dompi",
    description: "Catat transaksi dan rekap keuangan sesuai periodemu",
    lang: "id",
    start_url: "/beranda",
    scope: "/",
    display: "standalone",
    background_color: "#f8f6ee",
    theme_color: "#155744",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
