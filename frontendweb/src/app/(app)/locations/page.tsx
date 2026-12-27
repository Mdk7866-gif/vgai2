import type { Metadata } from "next";
import VisualSheetLibrary from "@/components/VisualSheetLibrary";

export const metadata: Metadata = { title: "Locations", robots: { index: false, follow: false } };
export default function Page() { return <VisualSheetLibrary kind="location" />; }
