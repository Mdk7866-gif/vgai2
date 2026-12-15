import type { ReactNode } from "react";

export const LIBRARY_CARD_GRID = "grid grid-cols-1 gap-5 @lg:grid-cols-2 @3xl:grid-cols-3 @5xl:grid-cols-4";

export default function LibraryWorkspace({ editor, editorOpen, children }: {
  editor: ReactNode;
  editorOpen: boolean | null;
  children: ReactNode;
}) {
  return (
    <div className={`grid h-full min-h-0 w-full max-w-full grid-cols-1 grid-rows-[minmax(0,1fr)] ${editorOpen === false ? "" : "lg:grid-cols-[minmax(0,1fr)_minmax(18rem,min(30rem,34vw))]"}`}>
      <div role="region" aria-label="Library items" tabIndex={0}
        className={`min-h-0 min-w-0 overflow-y-auto overscroll-contain px-4 py-5 md:px-8 md:py-7 ${editorOpen === true ? "hidden lg:block" : ""}`}>
        <div className="@container mx-auto flex max-w-[100rem] flex-col gap-8 pb-8">
          {children}
        </div>
      </div>
      {editor}
    </div>
  );
}
