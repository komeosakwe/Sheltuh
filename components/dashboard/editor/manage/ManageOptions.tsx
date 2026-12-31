import { type ReactNode } from "react";
import { type GetToken } from "@/lib/api/client";
import WhosGoingOption from "@/components/dashboard/editor/manage/WhosGoingOption";
import EventChatOption from "@/components/dashboard/editor/manage/EventChatOption";
import { InsightsBox } from "@/components/dashboard/editor/manage/ManageInsights";
import { CoverCard, OPTION_CONTROL_CLASS, OptionRow } from "@/components/dashboard/editor/manage/ManageParts";
import DashSelect from "@/components/dashboard/ui/DashSelect";
import { AgeIcon, ChevronDownIcon, FeeIcon, RefundIcon, TagIcon, TicketIcon } from "@/components/dashboard/ui/icons";
import type { EventRecord, ImageFocus } from "@/lib/api/types";
import { isAgeRestriction, type AgeRestriction } from "@/lib/age-restriction";
import { type FeePolicy } from "@/lib/types";
import { AGE_SELECT_ID, errorId } from "@/components/dashboard/editor/editor-ids";
import type { ManagePanel } from "@/components/dashboard/editor/editor-types";
import type { InsightsState } from "@/components/dashboard/editor/manage/ManageInsights";
import type { BookingFeeChoice } from "@/components/dashboard/editor/manage/manage-summary";
import type { EventPoster } from "@/lib/types";
import { fieldError as fieldErrorOf } from "@/components/dashboard/editor/field-errors";

/** The cover and the settings beside the rows (frame: "Options"), then the insights box. */
/**
 * The settings beside the rows. `editable`: a draft's (every setting opens its editor); `live`: a live event's, whose age
 * restriction can still change (the rest open what can be done instead).
 */
export function ManageOptions({
  editable,
  live,
  photoUrl,
  published,
  current,
  poster,
  imageFocus,
  title,
  setPanel,
  hasPhoto,
  ticketKind,
  external,
  feeChoice,
  chooseFeePolicy,
  feeWord,
  promoCodesPanel,
  refundWord,
  errors,
  clearErrors,
  places,
  ageRestriction,
  setAgeRestriction,
  ageOptions,
  ageWord,
  saveToken,
  saving,
  submitting,
  setVersion,
  eventPath,
  insights,
  neverSent,
}: {
  editable: boolean;
  live: boolean;
  photoUrl: string | null;
  published: boolean;
  current: EventRecord | undefined;
  poster: EventPoster;
  imageFocus: ImageFocus | null;
  title: string;
  setPanel: (panel: ManagePanel) => void;
  hasPhoto: boolean;
  ticketKind: string;
  external: boolean;
  feeChoice: BookingFeeChoice;
  chooseFeePolicy: (policy: FeePolicy) => void;
  feeWord: string;
  /** The event's promo codes panel, when it has one (its row is drawn then). */
  promoCodesPanel: ReactNode;
  refundWord: string;
  errors: Record<string, string>;
  clearErrors: (...keys: string[]) => void;
  places: { spots: number; sold: number };
  ageRestriction: AgeRestriction | null;
  setAgeRestriction: (age: AgeRestriction | null) => void;
  ageOptions: { value: string; label: string; disabled: boolean }[];
  ageWord: string;
  saveToken: GetToken;
  saving: boolean;
  submitting: boolean;
  setVersion: (next: string) => void;
  eventPath: string;
  insights: InsightsState;
  neverSent: boolean;
}) {
  const fieldError = (name: string) => fieldErrorOf(errors, name);

  /**
   * A setting's value where it can't be chosen here (while the event is in review or live), drawn
   * as the frames draw every value: the select's box with its chevron. It opens what can be done instead: the live
   * event's Tickets panel, or the Settings panel saying why it can't change and who can change it.
   */
  function settingButton(key: string, value: string, opens: "settings" | "live-tickets" | "promo-codes") {
    return (
      <button
        id={`option-${key}-button`}
        type="button"
        aria-labelledby={`option-${key} option-${key}-button`}
        aria-haspopup="dialog"
        aria-controls={`panel-${opens}`}
        onClick={() => setPanel(opens)}
        className={OPTION_CONTROL_CLASS}
      >
        {value}
        <ChevronDownIcon className="size-5" />
      </button>
    );
  }

  // The photo as the photo field shows it; a live event's (public) photo once it can't be edited (no field then).
  const coverUrl = photoUrl ?? (!editable && published ? current?.imageUrl : undefined);
  return (
    <>
      <CoverCard
        poster={poster}
        imageUrl={coverUrl}
        imageFocus={coverUrl ? (photoUrl ? imageFocus : current?.imageFocus) : null}
        title={title}
        onEdit={editable ? () => setPanel("cover") : undefined}
        empty={editable && !hasPhoto}
      />
      <OptionRow icon={<TicketIcon />} label="Tickets" labelId="option-tickets">
        {editable ? (
          <button
            id="option-tickets-button"
            type="button"
            aria-labelledby="option-tickets option-tickets-button"
            aria-haspopup="dialog"
            aria-controls="panel-tickets"
            onClick={() => setPanel("tickets")}
            className={OPTION_CONTROL_CLASS}
          >
            {ticketKind}
            <ChevronDownIcon className="size-5" />
          </button>
        ) : (
          settingButton("tickets", ticketKind, published && !external ? "live-tickets" : "settings")
        )}
      </OptionRow>
      {!external && (
        <OptionRow icon={<FeeIcon />} label="Booking fee" labelId="option-fee">
          {editable && feeChoice !== "none" ? (
            // Who pays it on every paid ticket at once (the Tickets panel's Booking fee card is the same choice).
            <DashSelect
              aria-labelledby="option-fee"
              value={feeChoice}
              onChange={(e) => {
                const policy = e.target.value;
                if (policy !== "buyer-pays" && policy !== "organiser-absorbs") return;
                chooseFeePolicy(policy);
              }}
              options={[
                { value: "buyer-pays", label: "Buyers pay" },
                { value: "organiser-absorbs", label: "You pay" },
                ...(feeChoice === "mixed" ? [{ value: "mixed", label: "Mixed", disabled: true }] : []),
              ]}
            />
          ) : (
            settingButton("fee", feeWord, "settings")
          )}
        </OptionRow>
      )}
      {promoCodesPanel && (
        <OptionRow icon={<TagIcon />} label="Promo codes" labelId="option-promo-codes">
          {settingButton("promo-codes", "Manage", "promo-codes")}
        </OptionRow>
      )}
      {!external && (
        <OptionRow icon={<RefundIcon />} label="Refunds" labelId="option-refunds">
          {editable ? (
            <button
              id="option-refunds-button"
              type="button"
              aria-labelledby="option-refunds option-refunds-button"
              aria-haspopup="dialog"
              aria-controls="panel-refunds"
              onClick={() => setPanel("refunds")}
              className={OPTION_CONTROL_CLASS}
            >
              {refundWord}
              <ChevronDownIcon className="size-5" />
            </button>
          ) : (
            settingButton("refunds", refundWord, "settings")
          )}
        </OptionRow>
      )}
      {/* "Option · Age" (frame 807:11475): who can come, chosen here; relaxed only once tickets have sold. */}
      <div className="flex flex-col gap-2">
        <OptionRow icon={<AgeIcon />} label="Age" labelId="option-age">
          {editable || live ? (
            <DashSelect
              id={AGE_SELECT_ID}
              aria-labelledby="option-age"
              aria-invalid={errors.ageRestriction ? true : undefined}
              aria-describedby={errors.ageRestriction ? errorId("ageRestriction") : places.sold > 0 ? "option-age-hint" : undefined}
              value={ageRestriction ?? ""}
              onChange={(e) => {
                const value = e.target.value;
                setAgeRestriction(isAgeRestriction(value) ? value : null);
                clearErrors("ageRestriction");
              }}
              options={ageOptions}
            />
          ) : (
            settingButton("age", ageWord, "settings")
          )}
        </OptionRow>
        {(editable || live) && places.sold > 0 && !errors.ageRestriction && (
          <p id="option-age-hint" className="body-s text-muted">
            Tickets have sold, so it can only be relaxed.
          </p>
        )}
        {fieldError("ageRestriction")}
      </div>
      {/* "Option · Who's going": saved at once. Only for events ticketed on Sheltüh (the people going are its buyers). */}
      {!external && current && (
        <WhosGoingOption
          eventId={current.eventId}
          shown={current.whosGoingShown ?? true}
          locked={current.whosGoingLocked ?? false}
          getToken={saveToken}
          // Not while the form is saving: both move the version, and the save would be refused as changed meanwhile.
          disabled={saving || submitting}
          onSaved={(setting) => setVersion(setting.updatedAt)}
        />
      )}
      {/* "Event chat": the host's switch for the event's group chat, saved at once (absent while event chat is switched off). */}
      {!external && current && published && <EventChatOption eventId={current.eventId} slug={current.slug} getToken={saveToken} />}
      <InsightsBox
        insightsHref={`/dashboard/events/${eventPath}/analytics`}
        sold={places.sold}
        spots={places.spots}
        external={external}
        state={insights}
        stage={neverSent ? "draft" : published ? "live" : "not_live"}
      />
    </>
  );
}
