import type { ReactNode } from "react";

export const LIBRARY_CARD_GRID = "grid grid-cols-1 gap-5 @lg:grid-cols-2 @3xl:grid-cols-3 @5xl:grid-cols-4";

export default function LibraryWorkspace({ children }: { children: ReactNode }) {
  return <div className="@container mx-auto flex min-w-0 max-w-[100rem] flex-col gap-8 px-4 py-5 pb-20 md:px-8 md:py-7 md:pb-20">{children}</div>;
}
