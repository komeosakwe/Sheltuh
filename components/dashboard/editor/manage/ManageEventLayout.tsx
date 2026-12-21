import type { ReactNode } from "react";

/**
 * The Manage event page's arrangement (Latte's FINAL frame 807:11475, Desktop 1440): the top bar,
 * any notices, the tabs, then two columns 24px apart: the editor (the title block, the field rows,
 * the description) and, 400px wide, the options (the cover, the settings, the insights box). Below
 * 1280px (inside the organiser frame, the page column is too narrow for both) the options stack
 * under the editor, the cover first; on a phone everything is one column.
 */
export default function ManageEventLayout({
  topBar,
  notices,
  tabs,
  editor,
  options,
  below,
  panels,
}: {
  topBar: ReactNode;
  notices?: ReactNode;
  tabs: ReactNode;
  editor: ReactNode;
  options: ReactNode;
  /** After the columns (a live event's ticket and message panels). */
  below?: ReactNode;
  /** The row editors (EditorPanel), closed until a row opens one. */
  panels?: ReactNode;
}) {
  return (
    <div data-manage-event="" className="flex min-w-0 flex-col gap-6">
      {topBar}
      {notices}
      {tabs}
      <div className="flex min-w-0 flex-col gap-6 col-lg:flex-row col-lg:items-start">
        <div data-manage-editor="" className="flex min-w-0 flex-1 flex-col gap-4">
          {editor}
        </div>
        <div data-manage-options="" className="flex min-w-0 flex-col gap-4 col-lg:w-100 col-lg:shrink-0">
          {options}
        </div>
      </div>
      {below}
      {panels}
    </div>
  );
}
