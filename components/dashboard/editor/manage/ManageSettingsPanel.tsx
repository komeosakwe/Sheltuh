import { SUPPORT_EMAIL } from "@/lib/contact";
import EditorPanel from "@/components/dashboard/editor/manage/EditorPanel";
import { BODY_S_STRONG } from "@/components/dashboard/editor/manage/ManageParts";
import type { ManagePanel } from "@/components/dashboard/editor/editor-types";

/**
 * The Settings panel: the settings that can't be chosen on the page (while the event is in review or live), and why,
 * with who can change them.
 */
export function ManageSettingsPanel({
  panel,
  closePanel,
  ageWord,
  external,
  feeWord,
  refundWord,
  locked,
  published,
}: {
  panel: ManagePanel | null;
  closePanel: (name: ManagePanel) => () => void;
  ageWord: string;
  external: boolean;
  feeWord: string;
  refundWord: string;
  locked: boolean;
  published: boolean;
}) {
  return (
    <EditorPanel name="settings" open={panel === "settings"} onClose={closePanel("settings")} title="Settings" note={null}>
      <dl className="flex flex-col gap-4 text-foreground">
        <div className="flex flex-col gap-2">
          <dt className={BODY_S_STRONG}>Age</dt>
          <dd className="text-sm">{ageWord}</dd>
        </div>
        {!external && (
          <>
            <div className="flex flex-col gap-2">
              <dt className={BODY_S_STRONG}>Booking fee</dt>
              <dd className="text-sm">{feeWord}</dd>
            </div>
            <div className="flex flex-col gap-2">
              <dt className={BODY_S_STRONG}>Refunds</dt>
              <dd className="text-sm">{refundWord}</dd>
            </div>
          </>
        )}
      </dl>
      {locked && (
        <p className="body-s text-muted">
          {published ? "A live event’s" : "While it’s in review, an event’s"} booking fee and refunds can&rsquo;t be changed here. To
          change one, email{" "}
          <a href={`mailto:${SUPPORT_EMAIL}`} className="text-foreground underline underline-offset-4">
            {SUPPORT_EMAIL}
          </a>
          .
        </p>
      )}
    </EditorPanel>
  );
}
