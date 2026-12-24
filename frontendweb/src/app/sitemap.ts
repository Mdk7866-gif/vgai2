import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

const PUBLIC_PAGES = [
  "/",
  "/how-it-works",
  "/about",
  "/pricing",
  "/terms-and-conditions",
  "/cancellation-refund-policy",
  "/privacy-policy",
  "/contact",
];

export default function sitemap(): MetadataRoute.Sitemap {
  return PUBLIC_PAGES.map((path) => ({ url: new URL(path, SITE_URL).href }));
}
