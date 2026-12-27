import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Project folders", robots: { index: false, follow: false } };
export default function FoldersLayout({ children }: { children: ReactNode }) { return children; }
