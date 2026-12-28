import { type ReactNode } from "react";
import EditorPanel from "@/components/dashboard/editor/manage/EditorPanel";
import {
  canAddSection,
  SectionFields,
  sectionPanelName,
  sectionSummary,
  type SectionDraft,
} from "@/components/dashboard/editor/manage/SectionsEditor";
import { FieldRow, manageButtonClass } from "@/components/dashboard/editor/manage/ManageParts";
import { LinkIcon, MusicIcon, TextIcon, UsersIcon } from "@/components/dashboard/ui/icons";
import { type EventSectionType } from "@/lib/event-sections";
import { addSectionId } from "@/components/dashboard/editor/editor-ids";
import type { ManagePanel } from "@/components/dashboard/editor/editor-types";

/** "+ Link", "+ Lineup", "+ Playlist" (frame 807:11475, "Add more": the 48px outlined buttons), then Show more. */
export function AddMoreRow({
  showMoreButton,
  sections,
  addSection,
}: {
  showMoreButton: ReactNode;
  sections: SectionDraft[];
  addSection: (type: EventSectionType) => void;
}) {
  const kinds = [
    { type: "links", label: "+ Link" },
    { type: "lineup", label: "+ Lineup" },
    { type: "playlist", label: "+ Playlist" },
  ] as const;
  return (
    <div data-add-more="" className="flex flex-wrap items-center gap-2">
      {kinds
        .filter((kind) => canAddSection(sections, kind.type))
        .map((kind) => (
          <button
            key={kind.type}
            id={addSectionId(kind.type)}
            type="button"
            data-add-section={kind.type}
            aria-haspopup="dialog"
            onClick={() => addSection(kind.type)}
            className={manageButtonClass("outline")}
          >
            {kind.label}
          </button>
        ))}
      {showMoreButton}
    </div>
  );
}

/** The sections added (each a row that opens its panel), then "More to say? + New section" (frame: "New section"). */
export function SectionRows({
  sections,
  sectionErrors,
  setPanel,
  addSection,
}: {
  sections: SectionDraft[];
  sectionErrors: Record<string, string>;
  setPanel: (panel: ManagePanel) => void;
  addSection: (type: EventSectionType) => void;
}) {
  const icons = { links: <LinkIcon />, lineup: <UsersIcon />, playlist: <MusicIcon />, custom: <TextIcon /> };
  return (
    <>
      {sections.map((draft, index) => {
        const summary = sectionSummary(draft);
        const name = sectionPanelName(draft);
        const flagged = Object.keys(sectionErrors).some((key) => key === `sections[${index}]` || key.startsWith(`sections[${index}].`));
        return (
          <FieldRow
            key={draft.id}
            id={`section-row-${draft.id}`}
            icon={icons[draft.type]}
            name={summary.name}
            placeholder={summary.empty}
            flagged={flagged}
            onOpen={() => setPanel(name)}
            controls={`panel-${name}`}
          >
            {summary.text}
          </FieldRow>
        );
      })}
      {canAddSection(sections, "custom") && (
        <div data-new-section="" className="flex flex-wrap items-center justify-center gap-4">
          <p className="text-base leading-[1.3] tracking-[-0.0075em] text-muted">More to say?</p>
          <button
            id={addSectionId("custom")}
            type="button"
            data-add-section="custom"
            aria-haspopup="dialog"
            onClick={() => addSection("custom")}
            className={manageButtonClass("outline")}
          >
            + New section
          </button>
        </div>
      )}
    </>
  );
}

/** Each section's panel: its fields, and Remove this section. Kept mounted (EditorPanel), as the other panels are. */
export function SectionPanels({
  sections,
  panel,
  closePanel,
  sectionErrors,
  changeSection,
  removeSection,
}: {
  sections: SectionDraft[];
  panel: ManagePanel | null;
  closePanel: (name: ManagePanel) => () => void;
  sectionErrors: Record<string, string>;
  changeSection: (index: number, next: SectionDraft) => void;
  removeSection: (index: number) => void;
}) {
  return sections.map((draft, index) => {
  const name = sectionPanelName(draft);
  const title = { links: "Links", lineup: "Lineup", playlist: "Playlist", custom: "Your section" }[draft.type];
  return (
    <EditorPanel
      key={draft.id}
      name={name}
      open={panel === name}
      onClose={() => {
        closePanel(name)();
        // Back to its row (the "+ …" that opened it is gone now). Removed, there's no row: removeSection chose.
        document.getElementById(`section-row-${draft.id}`)?.focus();
      }}
      title={title}
    >
      <SectionFields
        draft={draft}
        index={index}
        errors={sectionErrors}
        onChange={(next) => changeSection(index, next)}
        onRemove={() => removeSection(index)}
      />
    </EditorPanel>
  );
});
}
