import type { Metadata } from "next";
import HomePage from "@/components/HomePage";
import { SITE_DESCRIPTION } from "@/lib/site";

export const metadata: Metadata = {
  title: { absolute: "vgAI2 | AI Video Creation Studio" },
  description: SITE_DESCRIPTION,
  alternates: { canonical: "/" },
};

export default function Page() {
  return <HomePage />;
}
