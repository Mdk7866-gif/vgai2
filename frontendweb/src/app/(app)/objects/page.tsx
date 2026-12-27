import type { Metadata } from "next";
import VisualSheetLibrary from "@/components/VisualSheetLibrary";

export const metadata: Metadata = { title: "Objects", robots: { index: false, follow: false } };
export default function Page() { return <VisualSheetLibrary kind="object" />; }
