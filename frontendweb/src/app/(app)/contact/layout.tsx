import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Contact",
  description: "Contact vgAI2 support or founder Mujahid Khan about the AI video creation studio.",
  alternates: { canonical: "/contact" },
};

export default function ContactLayout({ children }: { children: React.ReactNode }) {
  return children;
}
