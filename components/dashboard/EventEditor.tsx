"use client";

import { useEffect, useEffectEvent, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import InlineReauth, { signedInAgainMessage } from "@/components/auth/InlineReauth";
import { track } from "@/lib/analytics";
import { ApiError } from "@/lib/api/client";
import BeforeYouGo from "@/components/events/BeforeYouGo";
import { type PickedOrganiser } from "@/components/admin/AdminOrganiserPicker";
import EventClipField, { clipStatusText } from "@/components/dashboard/EventClipField";
import EventExtraPhotosField, { EXTRA_PHOTOS_INPUT_ID, useExtraPhotos } from "@/components/dashboard/EventExtraPhotosField";
import EventImageField from "@/components/dashboard/EventImageField";
import FormattingToolbar, { formattingHint, useTextFormatting } from "@/components/dashboard/FormattingToolbar";
import { PAYOUTS_SETUP_HREF, PayoutsPublishError } from "@/components/dashboard/PayoutsRequired";
import RefundPolicyField from "@/components/dashboard/RefundPolicyField";
import MessageHoldersPanel from "@/components/dashboard/MessageHoldersPanel";
import ReleaseTicketsPanel from "@/components/dashboard/ReleaseTicketsPanel";
import TicketLockPanel from "@/components/dashboard/TicketLockPanel";
import {
  PLACES_UNAVAILABLE_NOTE,
  useVenueLocation,
  VENUE_LOCATION_ERROR_ID,
  VENUE_LOCATION_ID,
  venuePlaceKey,
} from "@/components/dashboard/VenueLocationField";
import type { PickedPlace } from "@/components/dashboard/VenuePlaceSearch";
import {
  hasZoneChoice,
  useVenuePlace,
  VENUE_SUBURB_ID,
  VENUE_TIME_ZONE_ID,
  venueZoneName,
  type VenueResolution,
} from "@/components/dashboard/VenueSuburbField";
import SeatingChoiceField, { initialSeatingChoice, seatMapHref, type SeatingChoice } from "@/components/dashboard/SeatingChoice";
import { ClipSyncError, useEventClip, type ClipRoutes } from "@/components/dashboard/useEventClip";
import EditorBar from "@/components/dashboard/editor/EditorBar";
import EditorCard from "@/components/dashboard/editor/EditorCard";
import EditorShell from "@/components/dashboard/editor/EditorShell";
import EditorSummary from "@/components/dashboard/editor/EditorSummary";
import {
  buyerPrice,
  CHECK_ACTION,
  CheckAction,
  CheckRow,
  compactWhen,
  EventMiniCard,
  PhonePreviewCard,
  PreviewColumnHead,
  Segmented,
  StepsHeader,
  WhatHappensNext,
} from "@/components/dashboard/editor/StepsParts";
import ErrorSummary, { type ErrorSummaryItem } from "@/components/dashboard/editor/ErrorSummary";
import { PreviewButton, PreviewPanel, PreviewSheet, usePreviewPlacement } from "@/components/dashboard/editor/PreviewPanel";
import EditorPanel from "@/components/dashboard/editor/manage/EditorPanel";
import PromoCodesPanel from "@/components/dashboard/PromoCodesPanel";
import ManageEventLayout from "@/components/dashboard/editor/manage/ManageEventLayout";
import {
  canAddSection,
  emptySection,
  sectionDrafts,
  sectionInputIdForPath,
  sectionInputs,
  sectionPanelName,
  type SectionDraft,
} from "@/components/dashboard/editor/manage/SectionsEditor";
import { PAYOUT_ACCOUNT_FALLBACK, usePayoutAccount } from "@/components/dashboard/usePayoutAccount";
import { useEventInsights } from "@/components/dashboard/editor/manage/ManageInsights";
import {
  BODY_S_STRONG,
  CategoryChips,
  MANAGE_TITLE_CLASS,
  ManageTabs,
  ManageTopBar,
  ModerationNote,
  TitleBlock,
  manageButtonClass,
  type ManageTab,
} from "@/components/dashboard/editor/manage/ManageParts";
import {
  bookingFeeChoice,
  bookingFeeControlValue,
  DEFAULT_FEE_POLICY,
  capacity,
  capacityLine,
  duplicateEventInput,
  manageEventStage,
  ticketTypesLine,
  venueLine,
  whenLine,
} from "@/components/dashboard/editor/manage/manage-summary";
import { saveBlob } from "@/components/analytics/ExportCsvButton";
import { downloadEventOrdersCsv } from "@/lib/api/event-orders";
import FormattedText from "@/components/ui/FormattedText";
import PublishChecklist, { PublishReady } from "@/components/dashboard/editor/PublishChecklist";
import OrganiserLogoField, { focusLogoPicker, LOGO_PICKER_ID } from "@/components/dashboard/OrganiserLogoField";
import {
  PUBLISH_REFUSAL_ID,
  PublishConfirm,
  PublishOutcomeView,
  type PublishOutcome,
} from "@/components/dashboard/editor/PublishParts";
import StepNav from "@/components/dashboard/editor/StepNav";
import {
  groupTicketPreset,
  formKeyedFieldErrors,
  draftErrors,
  errorFieldLabel,
  LOCATION_REQUIRED_TEXT,
  parseExternalPriceFrom,
  stepComplete,
  stepOfControlId,
  stepOfErrorKey,
  type EditorStep,
} from "@/components/dashboard/editor/draft";
import { draftToPreviewEvent } from "@/components/dashboard/editor/preview-event";
import BeforeYouGoFields from "@/components/dashboard/editor/BeforeYouGoFields";
import {
  BEFORE_YOU_GO_ADD_ID,
  beforeYouGoErrorsAfterRemove,
  beforeYouGoInputId,
  beforeYouGoItems,
  emptyBeforeYouGoRow,
  firstBeforeYouGoError,
  initialBeforeYouGoRows,
  withoutBeforeYouGoError,
  type BeforeYouGoRow,
  type BeforeYouGoRowErrors,
} from "@/components/dashboard/editor/before-you-go-rows";
import { Button } from "@/components/ui/Button";
import {
  adminAddEventExtraPhoto,
  adminCreateEvent,
  adminDeleteEventImage,
  adminGetEvent,
  adminRemoveEventExtraPhoto,
  adminSetEventImageDisplay,
  adminUpdateEvent,
  adminUploadEventImage,
} from "@/lib/api/admin";
import {
  createEventDraft,
  deleteEventImage,
  isPayoutsRequiredError,
  isRefundPolicyTightenedError,
  publishConflictCode,
  publishEvent,
  setEventImageDisplay,
  updateEventDraft,
  updateLiveEvent,
  uploadEventImage,
  getMyEvent,
  type EventInput,
  type LiveEventUpdateInput,
} from "@/lib/api/events";
import { isLogoRequiredError } from "@/lib/api/logo-required";
import { isPlacesUnavailableError } from "@/lib/api/places";
import type { AdminEventRecord, EventRecord, OrganiserRecord, TicketTypeBelowHeld, TicketTypeInput } from "@/lib/api/types";
import { SessionExpiredError } from "@/lib/auth/AuthContext";
import { useAccountOwner } from "@/lib/auth/useAccountOwner";
import { normaliseBeforeYouGo, validateBeforeYouGo, type BeforeYouGoPart } from "@/lib/before-you-go";
import { eventClipsEnabled } from "@/lib/clips-flag";
import {
  AGE_RESTRICTION_LABELS,
  AGE_RESTRICTION_TIGHTENED_CODE,
  AGE_RESTRICTIONS,
  ageRestrictionTightens,
  type AgeRestriction,
} from "@/lib/age-restriction";
import { validateEventSections, type EventSectionType } from "@/lib/event-sections";
import { describeBookingFeeShort } from "@/lib/fees";
import { eventZone, formatAud, formatEventDateShort, formatEventTime, formatTimeAgo, toDateTimeInputParts } from "@/lib/format";
import { lastEntryDate, lastEntryNeedsDate, type LastEntryTyped } from "@/lib/last-entry";
import { assignPoster } from "@/lib/live/assign-poster";
import { normaliseTicketNote, TICKET_NOTE_LABEL } from "@/lib/ticket-note";
import {
  apiReviewReason,
  organiserEventStatus,
  PUBLISH_REVIEW_REASON_TEXT,
  publishReviewReason,
  removedBefore,
} from "@/lib/organiser-events";
import { groupTicketsEnabled } from "@/lib/group-tickets-flag";
import { formatFeedPriceParts } from "@/lib/pricing";
import { DEFAULT_REFUND_POLICY, isValidRefundDays, type RefundPolicy } from "@/lib/refund-policy";
import { EVENTS_HREF } from "@/lib/organiser-nav";
import { sellsPaidTicketsOnSheltuh, type TicketingMode } from "@/lib/ticketing";
import { placeName, sameStreetLine } from "@/lib/place";
import { PLATFORM_TIME_ZONE, zoneShortLabel } from "@/lib/time-zones";
import { EVENT_CATEGORIES, type FeePolicy } from "@/lib/types";
import { FORM_HINT, FORM_INPUT, FORM_LABEL, TEXT_LINK } from "@/components/dashboard/editor/form-styles";
import { StepPanel } from "@/components/dashboard/editor/StepPanel";
import { adminClipRoutes, ORGANISER_CLIP_ROUTES } from "@/components/dashboard/editor/clip-routes";
import {
  invalidControlIds,
  isPlatformManaged,
  isStaleEditError,
  isUnanswered,
  MANAGE_PANELS,
  moderationNoteAt,
  newTicketType,
  orderedErrorKeys,
  panelOfControlId,
  sameDetails,
  saveLabel,
  startInstant,
} from "@/components/dashboard/editor/editor-helpers";
import {
  addSectionId,
  AGE_SELECT_ID,
  errorId,
  LIVE_SAVE_ID,
  MANAGE_SHOW_MORE_ID,
  PAYOUTS_NEEDED_ID,
  SECTION_TITLE,
} from "@/components/dashboard/editor/editor-ids";
import type { ManagePanel, Props, PublishedEvent, PublishRefusalCode } from "@/components/dashboard/editor/editor-types";
import { PICTURE_SUBMIT_ERROR, PUBLISH_REFUSALS } from "@/components/dashboard/editor/publish-refusals";
import { fieldError as fieldErrorOf, invalidProps as invalidPropsOf } from "@/components/dashboard/editor/field-errors";
import { eventInputFromForm } from "@/components/dashboard/editor/event-input";
import { useEventPhoto } from "@/components/dashboard/editor/useEventPhoto";
import { PriceFromField } from "@/components/dashboard/editor/PriceFromField";
import { DateFields } from "@/components/dashboard/editor/DateFields";
import { VenueFields } from "@/components/dashboard/editor/VenueFields";
import { TicketNoteCard } from "@/components/dashboard/editor/TicketNoteCard";
import { AdminOrganiserCard, AdminPublishCard, AdminTicketingCard } from "@/components/dashboard/editor/AdminCards";
import { TicketTypesCard, TicketTypesStepCard } from "@/components/dashboard/editor/TicketTypesCard";
import { publishChecklist } from "@/components/dashboard/editor/publish-checklist";
import { ManageMoreMenu } from "@/components/dashboard/editor/manage/ManageMoreMenu";
import { ManageFieldRows } from "@/components/dashboard/editor/manage/ManageFieldRows";
import { ManageOptions } from "@/components/dashboard/editor/manage/ManageOptions";
import { ManageSettingsPanel } from "@/components/dashboard/editor/manage/ManageSettingsPanel";
import { LiveManagePanels } from "@/components/dashboard/editor/manage/LiveManagePanels";
import { AddMoreRow, SectionPanels, SectionRows } from "@/components/dashboard/editor/manage/SectionRows";

// Moved to the editor's own modules; still exported from here for the pages and tests that import them.
export { pickerTime, pickerDate } from "@/components/dashboard/editor/PickerInput";
export { PICTURE_SUBMIT_ERROR, PICTURE_UPLOADING_TEXT } from "@/components/dashboard/editor/publish-refusals";
export { VENUE_NAME_HINT } from "@/components/dashboard/editor/editor-ids";

export default function EventEditor(props: Props) {
  const { getToken, initial, onReload } = props;
  const router = useRouter();
  const isAdmin = props.mode === "admin";
  // The Preview button's wrappers hide where the preview is a panel instead (not inside the organiser frame).
  const { besideFrom: previewBesideFrom } = usePreviewPlacement();
  // Captured while signed in: the account this draft belongs to, so that if
  // the session expires mid-edit, recovery only accepts signing back in as
  // this same account, and nothing is saved while someone else is signed in
  // (another tab) — never a different one saving over it. Every request a
  // save makes (the event, its photo, its clip; an admin's new organiser)
  // uses `saveToken`, bound to this account when it's called; `getToken`
  // (the page's) is only for reading (photo and clip previews).
  const { owner, otherAccount, getOwnerToken: saveToken } = useAccountOwner();

  const [title, setTitle] = useState(initial?.title ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  // The "Before you go" rows as typed (optional; three empty ones to start), checked raw so "Row 2" is the
  // second on screen, sent cleaned (null when all are blank, which clears them). Each input's error is shown
  // by it after a save (validateBeforeYouGo's rows); `errors.beforeYouGo` is the summary's one entry.
  const [beforeYouGoRows, setBeforeYouGoRows] = useState<BeforeYouGoRow[]>(() => initialBeforeYouGoRows(initial?.beforeYouGo));
  const [beforeYouGoErrors, setBeforeYouGoErrors] = useState<BeforeYouGoRowErrors>([]);
  const beforeYouGo = beforeYouGoItems(beforeYouGoRows);
  const [category, setCategory] = useState(initial?.category ?? EVENT_CATEGORIES[0].value);
  const [venueName, setVenueName] = useState(initial?.venueName ?? "");
  const [venueAddress, setVenueAddress] = useState(initial?.venueAddress ?? "");
  // The venue's suburb, and from it the event's state and time zone (owner plan S8), sent together.
  const venue = useVenuePlace(initial);
  // The zone the date and time inputs are in: the suburb's (or the zone chosen for it). Until that's
  // known, the saved event's own, Melbourne for a new one; the inputs keep their wall-clock times
  // when the place changes.
  const timeZone = venue.place?.timeZone ?? initial?.timeZone ?? PLATFORM_TIME_ZONE;
  // "Perth time" (the ACT's "Canberra time"), or "local time" while the suburb isn't known.
  const zoneName = venueZoneName(venue.place);
  const zoneChoice = hasZoneChoice(venue.place);
  const initialZone = initial?.timeZone ?? PLATFORM_TIME_ZONE;
  const [start, setStart] = useState(initial ? toDateTimeInputParts(initial.startsAt, initialZone) : { date: "", time: "" });
  const [end, setEnd] = useState(initial ? toDateTimeInputParts(initial.endsAt, initialZone) : { date: "", time: "" });
  // Last entry (optional), in the same zone. A clock time, whose date is the first time it comes round at or after
  // the start (lib/last-entry.ts), so overnight events need no date of their own; an event of 24 hours or more
  // (a festival's "Sunday 9 pm") asks for its date too (`lastEntryDay`, the saved one's to start with, so a save
  // never moves it). Blank time: none.
  const initialLastEntry = initial?.lastEntryAt ? toDateTimeInputParts(initial.lastEntryAt, initialZone) : { date: "", time: "" };
  const [lastEntryTime, setLastEntryTime] = useState(initialLastEntry.time);
  const [lastEntryDay, setLastEntryDay] = useState(initialLastEntry.date);
  // Whether either input holds a partly typed value (validity.badInput: its value reads as ""), so Clear is offered.
  const [lastEntryPartial, setLastEntryPartial] = useState({
    time: false,
    date: false,
  });
  const lastEntryDated = lastEntryNeedsDate(start, end);
  // The event became 24 hours or more: the date input starts from the date the time alone gave (so nothing moves),
  // unless it already holds one inside the event's dates (an edit to the start or end that came back).
  const [lastEntryWasDated, setLastEntryWasDated] = useState(lastEntryDated);
  if (lastEntryDated !== lastEntryWasDated) {
    setLastEntryWasDated(lastEntryDated);
    const inside = lastEntryDay !== "" && lastEntryDay >= start.date && lastEntryDay <= end.date;
    if (lastEntryDated && lastEntryTime && !inside) setLastEntryDay(lastEntryDate(start, lastEntryTime) ?? "");
  }
  const lastEntryTyped: LastEntryTyped = {
    date: lastEntryDay,
    time: lastEntryTime,
  };
  // Clear has something to clear: a time, a date (when one is asked for), or either input partly typed.
  const lastEntryClearable = Boolean(lastEntryTime || (lastEntryDated && lastEntryDay) || lastEntryPartial.time || lastEntryPartial.date);
  // The times keep their wall-clock values when the place's zone changes, so the instant moves: say
  // so by them ("Times are now Melbourne time (were Perth time)."). `shownZone`: the last known
  // place's zone (a saved event's own to start with; none for a new one, whose legends said
  // "local time"), updated while rendering when the place's zone changes.
  const [shownZone, setShownZone] = useState<string | null>(
    initial?.timeZone ? zoneShortLabel(initial.timeZone, initial.state) : null,
  );
  const [zoneNote, setZoneNote] = useState("");
  if (venue.place && zoneName !== shownZone) {
    setShownZone(zoneName);
    const timesTyped = Boolean(start.date || start.time || end.date || end.time || lastEntryTime || (lastEntryDated && lastEntryDay));
    setZoneNote(shownZone && timesTyped ? `Times are now ${zoneName} (were ${shownZone}).` : "");
  }
  // The venue's location (owner decisions A-D1 to A-D3): a Google place and the organiser's confirmed
  // pin, or a pin alone. The pin counts for the suburb it was confirmed in.
  const placeKey = venue.place ? venuePlaceKey(venue.place.name, venue.place.state) : null;
  const venueLocation = useVenueLocation(initial, placeKey, venue.suburb.trim());
  // What picking a Google place last filled each field with: a field is filled again only while it's
  // empty or still says that, never over what the organiser typed.
  const [prefilled, setPrefilled] = useState<{
    venueName?: string;
    venueAddress?: string;
    suburb?: string;
  }>({});
  // A Google pick that was an address, not a venue, left the venue name empty: say so under it until they type.
  const [venueNameHint, setVenueNameHint] = useState(false);
  const [ticketTypes, setTicketTypes] = useState<TicketTypeInput[]>(
    initial?.ticketTypes && initial.ticketTypes.length > 0 ? initial.ticketTypes : [newTicketType(DEFAULT_FEE_POLICY)],
  );
  // The organiser's Booking fee choice, kept apart from the tickets so it holds while every ticket is free (or there are
  // none): new tickets take it, and it's the one shown until a paid ticket says otherwise. The organiser absorbs it to start
  // (owner's decision, over the frames' "Buyer pays").
  const [feePolicyChoice, setFeePolicyChoice] = useState<FeePolicy>(
    () => bookingFeeControlValue(initial?.ticketTypes ?? [], DEFAULT_FEE_POLICY) ?? DEFAULT_FEE_POLICY,
  );
  // The paid tickets don't all have the same policy (or didn't when the event was opened): each ticket then has its own
  // "Who pays the booking fee?", kept until one choice is made for them all, so evening them out by hand doesn't take
  // the select away from under the person. Nothing is changed for them: a saved choice stays as it is.
  const [feesDiffer, setFeesDiffer] = useState(() => bookingFeeChoice(ticketTypes) === "mixed");
  if (!feesDiffer && bookingFeeChoice(ticketTypes) === "mixed") setFeesDiffer(true);
  /** The Booking fee setting: this policy on every ticket type, and on those added after. */
  function chooseFeePolicy(policy: FeePolicy) {
    setFeesDiffer(false);
    setFeePolicyChoice(policy);
    setTicketTypes((prev) => prev.map((ticket) => ({ ...ticket, feePolicy: policy })));
  }

  const [ticketingMode, setTicketingMode] = useState<TicketingMode>(initial?.ticketingMode ?? "sheltuh");
  const [externalTicketUrl, setExternalTicketUrl] = useState(initial?.externalTicketUrl ?? "");
  const [externalFree, setExternalFree] = useState(initial?.externalFree === true);
  // The organiser's "price from" as typed, in dollars (a number input's text); blank: none.
  const [externalPrice, setExternalPrice] = useState(
    initial?.externalPriceFromCents ? String(initial.externalPriceFromCents / 100) : "",
  );
  // Reserved seating (docs/design/seating.md §5.13): not a field of its own. An existing
  // event's comes from its seat map; a new event's decides where saving goes next.
  const [seatingChoice, setSeatingChoice] = useState<SeatingChoice>(() => initialSeatingChoice(initial));
  // Only for Sheltüh-ticketed events: a seat map can't go with external ticketing.
  const reservedSeating = ticketingMode === "sheltuh" && seatingChoice === "reserved";
  // The refund policy (Sheltüh-ticketed events only; docs/architecture.md, "Refund policy"). The days
  // are kept as typed, and while the other option is chosen, so switching back doesn't lose them.
  const [refundPolicy, setRefundPolicy] = useState<RefundPolicy>(initial?.refundPolicy ?? DEFAULT_REFUND_POLICY);
  const [refundDays, setRefundDays] = useState(initial?.refundDays !== undefined ? String(initial.refundDays) : "");
  // The line on every ticket (Sheltüh-ticketed events only), as typed; sent cleaned, blank clears it.
  const [ticketNote, setTicketNote] = useState(initial?.ticketNote ?? "");
  // The age restriction (lib/age-restriction.ts; null: not said) and the event page's sections as typed (SectionsEditor.tsx),
  // with the sections' errors by the API's paths (`sections[0].items[1].url`).
  const [ageRestriction, setAgeRestriction] = useState<AgeRestriction | null>(initial?.ageRestriction ?? null);
  const [sections, setSections] = useState<SectionDraft[]>(() => sectionDrafts(initial?.sections));
  const [sectionErrors, setSectionErrors] = useState<Record<string, string>>({});

  // Admin mode only.
  const [organiser, setOrganiser] = useState<PickedOrganiser | null>(null);
  const platformManaged = initial ? isPlatformManaged(initial) : organiser?.platformManaged === true;
  // Group tickets are paid, so a platform-managed organiser (free tickets only) has none to author.
  const groupsEnabled = groupTicketsEnabled() && !platformManaged;
  const [publish, setPublish] = useState(false);
  const [reason, setReason] = useState("");
  // The version being edited (expectedUpdatedAt): the loaded one, then each save's.
  const [version, setVersionState] = useState(initial?.updatedAt);
  /**
   * The version only moves forward: answers can land out of order (a Who's going change and a save), and an older
   * one must never be sent as the expected version (the save would be refused as changed meanwhile).
   */
  function setVersion(next: string) {
    setVersionState((prev) => (!prev || Date.parse(next) > Date.parse(prev) ? next : prev));
  }
  const [conflict, setConflict] = useState(false);
  // Admin: ticket types the last save cut to fewer than are sold and held in checkouts (AdminEventRecord.belowHeld).
  const [belowHeld, setBelowHeld] = useState<TicketTypeBelowHeld[]>([]);

  // The event's main photo as chosen here, until a save sends it (useEventPhoto.ts).
  const { imageFile, imageRemoved, imageFocus, bannerFit, syncImage, changeFocus, changeBannerFit, changePending, changeRemoved } = useEventPhoto(
    initial,
    saveToken,
  );
  // An admin's extra photos, waiting to be saved with the event (EventExtraPhotosField).
  const extraPhotos = useExtraPhotos();
  // Admin: a photo or clip request after the event was saved got no answer, so whether it went through, and with it
  // the event's version, isn't known. The details that save sent and the record it got back (see adminSave).
  const unansweredStep = useRef<{ sent: string; record: AdminEventRecord } | null>(null);
  // Set once the draft exists, so a retry after a failed photo upload updates
  // it instead of creating a duplicate.
  const [createdId, setCreatedId] = useState<string | null>(null);

  // The event's clip (docs/design/event-clips.md §5.4), while clip uploads are switched on. With
  // them off, an admin still sees a clip the event already has, and can describe or remove it
  // (decided at mount, so the field stays after it's removed); only choosing a new one needs the flag.
  const clipsOn = eventClipsEnabled();
  const [clipField] = useState(() => clipsOn || (isAdmin && Boolean(initial?.clip)));
  const clip = useEventClip({
    enabled: clipField,
    getToken: saveToken,
    saved: initial?.clip,
  });
  // The event as last saved, here: its photo is what the photo field shows, even when the
  // clip step after it failed (and the page wasn't told, or left).
  const [savedRecord, setSavedRecordState] = useState<EventRecord | undefined>(initial);
  /** The record as the server last answered it: shown here, and its version is the one the next save is made against. */
  function setSavedRecord(record: EventRecord) {
    setSavedRecordState(record);
    setVersion(record.updatedAt);
  }
  const formRef = useRef<HTMLFormElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const descriptionFormatting = useTextFormatting(descriptionRef, setDescription);
  // Organisers: the event as last saved here (or published from here, which the page may not have
  // passed back yet), else as loaded.
  const current = savedRecord ?? initial;
  const locked = !isAdmin && current ? current.status === "pending_review" || current.status === "published" : false;
  // Organisers: publishing it goes to review (and the button says "Send for review", with no
  // question first) when Sheltüh rejected or unpublished it last; for the other known reasons the
  // question says so (lib/organiser-events.ts).
  const eventReviewRequired = props.mode === "admin" ? undefined : props.eventReviewRequired;
  const removed = !isAdmin && current ? removedBefore(current) : null;
  const reviewReason = !isAdmin && current ? publishReviewReason(current, eventReviewRequired) : null;

  // Which of the three views of the one form is showing (docs/design/event-editor.md §5.0): view state
  // only. All three panels stay mounted (the others `hidden`), so nothing typed is lost between steps.
  const [step, setStep] = useState<EditorStep>(1);
  // The Manage event page (an organiser's saved event, `layout="manage"`): which row's editor is open, whether
  // "Show more" has opened the essentials, and the preview sheet opened from More ⋯. The same form: only where
  // its parts show differs, and every part stays mounted (EditorPanel), as the steps' panels do.
  const manage = props.mode !== "admin" && props.layout === "manage" && initial !== undefined;
  const [panel, setPanel] = useState<ManagePanel | null>(null);
  const [showMore, setShowMore] = useState(() => Boolean(initial?.beforeYouGo && initial.beforeYouGo.length > 0));
  // Last entry isn't drawn in the New event frames either: on the steps it waits behind its own button, as Before you go
  // does, and shows once asked for (or there's one, or an error). The Manage page's date panel always has it.
  // Once open it stays open (Clear empties it, and focus stays in it).
  const [showLastEntry, setShowLastEntry] = useState(() => Boolean(initialLastEntry.time));
  // The ticket's line isn't drawn in the frames either: on the steps it's a "+ Line on the ticket (optional)" at the foot
  // of Seating and refunds until asked for (or there's one, or an error).
  const [showTicketNote, setShowTicketNote] = useState(() => Boolean(initial?.ticketNote));
  const [previewOpen, setPreviewOpen] = useState(false);
  const insights = useEventInsights(manage && initial ? initial.eventId : null, getToken);
  // Step 3's Payouts row names the bank Stripe pays (frame 807:12226: "CommBank •••• 2210") once payouts are on.
  // Read once the Publish step is first shown (its checklist names the bank), not on every New event's open.
  const [publishStepSeen, setPublishStepSeen] = useState(false);
  if (step === 3 && !publishStepSeen) setPublishStepSeen(true);
  const payoutBank = usePayoutAccount(!isAdmin && !manage && props.payoutsEnabled === true && publishStepSeen, getToken);
  // When the editor was opened: what the checklist's "already ended" is judged against (advisory; the server decides).
  const [openedAt] = useState(() => Date.now());
  // The photo as it'd show (an object URL from EventImageField), for the summary and the live preview.
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  // "Add a short clip (optional)" (frame 807:11955): the clip field shows once asked for.
  const [clipOpen, setClipOpen] = useState(false);
  // The New event steps: the ticket types open for editing (a new one, or one with an error, is open anyway), and
  // whether the Preview column shows its phone card.
  const [openTickets, setOpenTickets] = useState<ReadonlySet<string>>(
    () => new Set(ticketTypes.filter((ticket) => !ticket.name.trim()).map((ticket) => ticket.id)),
  );
  const [previewShown, setPreviewShown] = useState(true);
  // Step 3's Submit for review: the save it starts goes on to send the event in (handleSave).
  const publishAfterSave = useRef(false);
  // A clip step that failed is explained, and focused, by the clip field (Event page step): show that step
  // in the same render, so the field is on screen when its focus effect runs.
  const [seenClipFailures, setSeenClipFailures] = useState(0);
  if (clip.state.failures !== seenClipFailures) {
    setSeenClipFailures(clip.state.failures);
    setStep(1);
    if (manage) setPanel("cover");
  }
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // Organisers' publish: the question is open; what it did; why it was refused (focused once shown).
  const [publishConfirm, setPublishConfirm] = useState(false);
  const [outcome, setOutcome] = useState<PublishOutcome | null>(null);
  const [publishRefusal, setPublishRefusal] = useState<PublishRefusalCode | null>(null);
  const publishOpenRef = useRef<HTMLButtonElement>(null);
  const publishCancelRef = useRef<HTMLButtonElement>(null);
  const publishRefusalRef = useRef<HTMLDivElement>(null);
  const outcomeRef = useRef<HTMLDivElement>(null);
  const focusPublish = useRef<"cancel" | "open" | "refusal" | "outcome" | null>(null);
  // The polite line by the buttons: said after signing in again in a recovery.
  const [status, setStatus] = useState<string | null>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  // Organisers: the publish was refused because payouts aren't set up (the server's message), and
  // so they're known to be off whatever the page loaded. Focus goes to the message once it's shown.
  const [payoutsError, setPayoutsError] = useState<string | null>(null);
  const [payoutsRefused, setPayoutsRefused] = useState(false);
  // Organisers: the last check on payouts here (onCheckPayouts). Failed: whether they're on isn't known any more.
  const [payoutsCheck, setPayoutsCheck] = useState<{ failed: boolean } | null>(null);
  const checkingPayouts = useRef(false);
  // Organisers: known to have no profile picture (logo) whatever the page loaded: a publish was refused for want of one.
  const [logoRefused, setLogoRefused] = useState(false);
  // Organisers: the picture as it was last added or removed in the editor's own picture field (null: not touched
  // here). The field stays on screen once used, so its "saved" status is read and focus isn't dropped.
  const [pictureHere, setPictureHere] = useState<{ logoUrl?: string } | null>(null);
  // Organisers: the picture field is uploading or removing (an upload under way isn't refused for want of one).
  const [pictureBusy, setPictureBusy] = useState(false);
  // Organisers: the picture field's own error, set by the bar's Submit for review pressed without one.
  const [pictureError, setPictureError] = useState<string | null>(null);
  // Set by the bar's Submit for review: the picker is focused (scrolled to the middle) once its error is shown.
  const focusPicture = useRef(false);
  // How many pictures the field has saved, and the latest (a publish refused for want of one checks whether one was
  // saved since it was sent: then it's not "none").
  const pictureSaves = useRef(0);
  const latestPicture = useRef<string | undefined>(undefined);
  const payoutsErrorRef = useRef<HTMLDivElement>(null);
  const focusPayoutsError = useRef(false);
  // A save refused for making the refund policy less generous: focus goes to the days (from one number
  // of days to another), else to the policy's chosen option.
  const refundChoiceRef = useRef<HTMLSelectElement>(null);
  const refundDaysRef = useRef<HTMLInputElement>(null);
  const lastEntryRef = useRef<HTMLInputElement>(null);
  const lastEntryDayRef = useRef<HTMLInputElement>(null);
  const lastEntryClearRef = useRef<HTMLButtonElement>(null);
  const focusRefund = useRef<"choice" | "days" | null>(null);
  // A save that didn't validate here: focus goes to the first field that needs fixing, once its error is shown.
  const focusInvalidId = useRef<string | null>(null);
  // Focus goes to the first of these that's on the page once it renders (a section removed: the next row, …).
  const focusFirstOf = useRef<string[] | null>(null);
  const stepTitleRef = useRef<HTMLHeadingElement>(null);
  // Set by a step change the person made (Next, Back, the rail): the new step's title is scrolled to and focused.
  const focusStepTitle = useRef(false);

  useEffect(() => {
    if (focusStepTitle.current && stepTitleRef.current) {
      focusStepTitle.current = false;
      stepTitleRef.current.focus({ preventScroll: true });
      // The page's scroll-padding clears the header. (Not in every browser engine or test DOM: then focus alone.)
      stepTitleRef.current.scrollIntoView?.({ block: "start" });
    }
    if (focusInvalidId.current) {
      const element = document.getElementById(focusInvalidId.current);
      focusInvalidId.current = null;
      element?.focus();
    }
    if (focusFirstOf.current) {
      const ids = focusFirstOf.current;
      focusFirstOf.current = null;
      for (const id of ids) {
        const element = document.getElementById(id);
        if (element) {
          element.focus();
          break;
        }
      }
    }
    if (focusRefund.current) {
      const element = focusRefund.current === "days" ? refundDaysRef.current : refundChoiceRef.current;
      if (element) {
        focusRefund.current = null;
        element.focus();
      }
    }
    if (focusPublish.current) {
      const target = {
        cancel: publishCancelRef,
        open: publishOpenRef,
        refusal: publishRefusalRef,
        outcome: outcomeRef,
      }[focusPublish.current].current;
      if (target) {
        focusPublish.current = null;
        target.focus();
      }
    }
    if (focusPicture.current) {
      focusPicture.current = false;
      focusLogoPicker();
    }
    if (!focusPayoutsError.current || !payoutsErrorRef.current) return;
    focusPayoutsError.current = false;
    payoutsErrorRef.current.focus();
  });

  // Paid Sheltüh tickets, as on screen, while the organiser's payouts are off: publishing will be refused.
  const payoutsNeeded =
    props.mode !== "admin" &&
    (props.payoutsEnabled === false || payoutsRefused) &&
    sellsPaidTicketsOnSheltuh({ ticketingMode, ticketTypes });
  // Known before anything is pressed: publishing isn't offered (it can't go through), only what to set up. Refused by the
  // server though the page thought they were on: the refusal says so, and Publish… stays, to try again once they are.
  // Couldn't be checked again: it's offered, and the server answers.
  const payoutsBlocked = payoutsNeeded && props.payoutsEnabled === false && !payoutsCheck?.failed;
  const submitDescription = payoutsError ? "publish-payouts-error" : payoutsNeeded ? PAYOUTS_NEEDED_ID : undefined;
  /**
   * Whether payouts are still off, read again: they may have been set up in another tab since the page loaded, and a
   * reload would lose what's typed. Quiet: what's on screen stays until the answer, and only what it changes moves.
   */
  async function checkPayouts() {
    if (props.mode === "admin" || !props.onCheckPayouts || checkingPayouts.current) return;
    checkingPayouts.current = true;
    // The "Set up payouts" link has focus (it was opened from here) and goes once they're on: focus goes on to Publish…,
    // unless it was moved somewhere else meanwhile.
    const link = document.activeElement?.closest("[data-check='payouts'], [data-payouts-error]") ? document.activeElement : null;
    try {
      const on = await props.onCheckPayouts();
      if (on) {
        setPayoutsRefused(false);
        setPayoutsError(null);
        const focused = document.activeElement;
        if (initial && link && (focused === link || focused === document.body)) focusPublish.current = "open";
      }
      setPayoutsCheck({ failed: false });
    } catch {
      // Not swallowed: Publish… is offered, and the server says whether it can go through.
      setPayoutsCheck({ failed: true });
    } finally {
      checkingPayouts.current = false;
    }
  }
  const payoutsTabShown = useEffectEvent(() => {
    if (document.visibilityState === "visible") void checkPayouts();
  });
  useEffect(() => {
    if (!payoutsNeeded) return;
    const onVisible = () => payoutsTabShown();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [payoutsNeeded]);
  // The organiser has no profile picture (logo), as the editor's own picture field last left it, else as the page
  // loaded it or a refused publish said: publishing and sending for review are refused (400 `logo_required`) until
  // they add one.
  const logoNeeded =
    props.mode !== "admin" && (pictureHere ? !pictureHere.logoUrl : props.organiserHasLogo === false || logoRefused);
  // The picture field, in place (no trip to the Profile page, which would lose an unsaved event): while one's needed,
  // and once it's been used here.
  const showPicture = props.mode !== "admin" && (logoNeeded || pictureHere !== null);

  const reauthForm = props.mode === "admin" ? (props.reauthForm ?? true) : true;

  /** The expired-session message (and the sign-in form, if this editor has it) is shown, or gone. */
  function showSessionExpired(expired: boolean) {
    setSessionExpired(expired);
    if (props.mode === "admin" && (expired || sessionExpired)) props.onReauthNeeded?.(expired);
  }

  /** Someone else is signed in by now (another tab): open the recovery, which takes only this draft's account. */
  function refuseOtherAccount(): boolean {
    if (!otherAccount) return false;
    showSessionExpired(true);
    setSubmitError(new SessionExpiredError().message);
    return true;
  }

  function handleError(err: unknown, fallback: string) {
    // The clip step failed or was cancelled: the clip field already says why (the event itself was saved).
    if (err instanceof ClipSyncError) return;
    if (err instanceof SessionExpiredError) {
      showSessionExpired(true);
      setSubmitError(err.message);
      return;
    }
    // An organiser's save of a version someone else has changed since (a live edit's `event_changed`, a draft's
    // `event_edit_conflict`): the same "someone changed this, reload" note.
    if (!isAdmin && isStaleEditError(err)) {
      setConflict(true);
      setSubmitError(null);
      return;
    }
    // The event has orders, and its age restriction may only be relaxed: the reason is by Age, which is focused.
    if (err instanceof ApiError && err.status === 409 && err.body?.code === AGE_RESTRICTION_TIGHTENED_CODE) {
      setErrors((prev) => ({ ...prev, ageRestriction: err.fieldErrors?.ageRestriction ?? err.message }));
      setSubmitError("Not saved: the age restriction can\u2019t be made stricter now. See Age.");
      focusControl(AGE_SELECT_ID);
      return;
    }
    if (isAdmin && err instanceof ApiError && err.status === 409 && err.fieldErrors?.expectedUpdatedAt) {
      setConflict(true);
      setSubmitError(null);
      return;
    }
    // An organiser's publish, refused until their payouts are set up: the reason and the way to fix it, focused.
    // (An admin's save gets it as any other refusal: fieldErrors.ticketTypes by the tickets, the message below.)
    if (!isAdmin && isPayoutsRequiredError(err)) {
      setPayoutsRefused(true);
      setPayoutsError(err.message);
      focusPayoutsError.current = true;
      showSection(3, "publish");
      return;
    }
    // The event has orders, and the policy may only become more generous: the reason is by the policy
    // (fieldErrors.refundPolicy), focus goes there, and the line by the buttons points to it.
    if (isRefundPolicyTightenedError(err)) {
      setErrors((prev) => ({
        ...prev,
        ...err.fieldErrors,
        refundPolicy: err.fieldErrors?.refundPolicy ?? err.message,
      }));
      setSubmitError("Not saved: the refund policy can\u2019t be made less generous now. See Refunds.");
      // From one number of days to more: the days are what to change. Otherwise the choice is.
      const saved = savedRecord ?? initial;
      focusRefund.current = saved?.refundPolicy === "days_before" && refundPolicy === "days_before" ? "days" : "choice";
      showSection(2, "refunds");
      return;
    }
    // Google couldn't check the place being saved: the pin alone instead (a confirmed pin is kept).
    if (isPlacesUnavailableError(err)) venueLocation.manual(PLACES_UNAVAILABLE_NOTE);
    if (err instanceof ApiError && err.fieldErrors) {
      // The sections' errors are shown by their inputs (keyed by path), with one entry in the summary.
      const sectionPaths: Record<string, string> = {};
      const rest: Record<string, string> = {};
      for (const [key, message] of Object.entries(err.fieldErrors)) {
        if (key.startsWith("sections[")) sectionPaths[key] = message;
        else rest[key] = message;
      }
      if (Object.keys(sectionPaths).length > 0) {
        showSectionErrors(sectionPaths);
        rest.sections ??= Object.values(sectionPaths)[0];
      }
      const fieldErrors = formKeyedFieldErrors(rest);
      setErrors((prev) => ({ ...prev, ...fieldErrors }));
      // Focus the first field the API refused, as for this form's own errors (its message is read with it).
      focusFirstInvalid(fieldErrors);
    }
    setSubmitError(err instanceof Error ? err.message : fallback);
  }

  /** Fields were edited: their old errors (ours or the server's) no longer apply. */
  function clearErrors(...keys: string[]) {
    setErrors((prev) => {
      if (!keys.some((key) => prev[key])) return prev;
      const next = { ...prev };
      for (const key of keys) delete next[key];
      return next;
    });
  }

  /** A refund field changed: its old error (ours or the server's) no longer applies. */
  function clearRefundErrors() {
    setErrors((prev) => {
      if (!prev.refundPolicy && !prev.refundDays) return prev;
      const next = { ...prev };
      delete next.refundPolicy;
      delete next.refundDays;
      return next;
    });
  }

  /**
   * Shows a part of the form: its step, and on the Manage event page the panel it's in (`null`: the page
   * itself, any open panel closed).
   */
  function showSection(next: EditorStep, managePanel: ManagePanel | null) {
    setStep(next);
    if (manage) setPanel(managePanel);
  }

  /**
   * Where a control is on the Manage event page: the panel it's in (read from the page, as every panel stays
   * mounted), or the page itself; and whether it's among the essentials "Show more" opens.
   */
  function manageSpot(id: string): {
    panel: ManagePanel | null;
    essentials: boolean;
  } {
    const element = document.getElementById(id);
    if (!element) return { panel: panelOfControlId(id), essentials: false };
    const name = element.closest<HTMLElement>("[data-editor-panel]")?.dataset.editorPanel;
    const inPanel: ManagePanel | null = name?.startsWith("section-")
      ? `section-${name.slice("section-".length)}`
      : (MANAGE_PANELS.find((candidate) => candidate === name) ?? null);
    return {
      panel: inPanel,
      essentials: element.closest("[data-essentials]") !== null,
    };
  }

  /** Puts a control on screen: its step (the others' panels are hidden), or on the Manage event page its panel. */
  function revealControl(id: string) {
    setStep(stepOfControlId(id));
    if (!manage) return;
    const spot = manageSpot(id);
    setPanel(spot.panel);
    if (spot.essentials) setShowMore(true);
  }

  /** Focus goes to this control once it's on screen: its step or panel is shown first. */
  function focusControl(id: string) {
    focusInvalidId.current = id;
    revealControl(id);
  }

  /** The first field that needs fixing among `fieldErrors` (this form's order), focused on its step. */
  function focusFirstInvalid(fieldErrors: Record<string, string>) {
    // The rows as a save checks them: the first input with an error, else (the API's) the first input.
    const rowErrors = validateBeforeYouGo(beforeYouGo)?.rows ?? [];
    const first =
      invalidControlIds(fieldErrors, ticketTypes.length, start, end, zoneChoice, beforeYouGoTarget(rowErrors), sectionsTarget(sectionErrorsRef.current))[0] ?? null;
    focusInvalidId.current = first;
    if (first) revealControl(first);
  }

  /** Who pays the booking fee on a ticket added now: what the Booking fee setting shows, else (tickets differ) the latest choice. */
  function newTicketFeePolicy(): FeePolicy {
    return bookingFeeControlValue(ticketTypes, feePolicyChoice) ?? feePolicyChoice;
  }

  function updateTicket(index: number, patch: Partial<TicketTypeInput>) {
    setTicketTypes((prev) => prev.map((t, i) => (i === index ? { ...t, ...patch } : t)));
    // A ticket's own "Who pays the booking fee?" is the latest choice too: tickets added next take it.
    if (patch.feePolicy) setFeePolicyChoice(patch.feePolicy);
    if (patch.opensAfterPrevious !== undefined) clearErrors(`ticket-${index}-lock`);
    // People per ticket moves the quantity with it (and a free group's price error is about the size).
    if (patch.admits !== undefined) clearErrors(`ticket-${index}-admits`, `ticket-${index}-qty`, `ticket-${index}-price`);
  }

  /** "Add a group ticket": a "Group of 4" tier beside the others, on sale with them (it doesn't wait for the one above), price next. */
  function addGroupTicket() {
    const next = ticketTypes.length;
    const added = { ...groupTicketPreset(crypto.randomUUID()), feePolicy: newTicketFeePolicy() };
    setOpenTickets((prev) => new Set(prev).add(added.id));
    setTicketTypes((prev) => [...prev, added]);
    focusControl(`ticket-${next}-price`);
  }

  function removeTicket(index: number) {
    setTicketTypes((prev) =>
      prev
        .filter((_, i) => i !== index)
        // A ticket that becomes the first has no ticket above it to wait for.
        .map((t, i) => (i === 0 && t.opensAfterPrevious ? { ...t, opensAfterPrevious: false } : t)),
    );
    // The tick boxes' errors are keyed by position, which just changed.
    setErrors((prev) => {
      const next = { ...prev };
      for (const key of Object.keys(next)) if (/^ticket-\d+-lock$/.test(key)) delete next[key];
      return next;
    });
  }

  /** The sections' errors (ours or the API's), kept in a ref too: a save focuses the first in the same turn. */
  const sectionErrorsRef = useRef<Record<string, string>>({});
  function showSectionErrors(next: Record<string, string>) {
    sectionErrorsRef.current = next;
    setSectionErrors(next);
  }

  /** Where a sections error is focused: the first input showing one, else the first section's row (on the page). */
  function sectionsTarget(errorsByPath: Record<string, string> = sectionErrors): string {
    for (const path of Object.keys(errorsByPath)) {
      const spot = sectionInputIdForPath(path);
      if (spot) return spot.id;
    }
    return sections[0] ? `section-row-${sections[0].id}` : "";
  }

  /** A section changed: its rows' errors no longer apply (positions may have moved). */
  function changeSection(index: number, next: SectionDraft) {
    setSections((prev) => prev.map((draft, i) => (i === index ? next : draft)));
    if (Object.keys(sectionErrorsRef.current).length > 0) showSectionErrors({});
    clearErrors("sections");
  }

  /** "+ Link", "+ Lineup", "+ Playlist", "+ New section": the section is added and its panel opened. */
  function addSection(type: EventSectionType) {
    if (!canAddSection(sections, type)) return;
    const added = emptySection(type);
    setSections((prev) => [...prev, added]);
    setPanel(sectionPanelName(added));
  }

  /**
   * Remove this section: off the page (on the next save); the panel closes and focus goes to the next section's row,
   * else the "+ …" button that's back for its kind, else Show more.
   */
  function removeSection(index: number) {
    const removed = sections[index];
    const next = sections[index + 1];
    focusFirstOf.current = [
      ...(next ? [`section-row-${next.id}`] : []),
      ...(removed ? [addSectionId(removed.type)] : []),
      MANAGE_SHOW_MORE_ID,
    ];
    setSections((prev) => prev.filter((_, i) => i !== index));
    showSectionErrors({});
    clearErrors("sections");
    setPanel(null);
  }

  /** Where a "Before you go" error is focused: the first input showing one, else the first row's label (or Add a row). */
  function beforeYouGoTarget(rowErrors: BeforeYouGoRowErrors): string {
    const first = firstBeforeYouGoError(rowErrors);
    if (first) return beforeYouGoInputId(first.index, first.part);
    return beforeYouGoRows.length > 0 ? beforeYouGoInputId(0, "label") : BEFORE_YOU_GO_ADD_ID;
  }

  /** The rows' errors changed: the summary's entry says the first one left, and goes once none is. */
  function showBeforeYouGoErrors(next: BeforeYouGoRowErrors) {
    setBeforeYouGoErrors(next);
    const first = firstBeforeYouGoError(next);
    setErrors((prev) => {
      if (first) return prev.beforeYouGo === first.message ? prev : { ...prev, beforeYouGo: first.message };
      if (!prev.beforeYouGo) return prev;
      const rest = { ...prev };
      delete rest.beforeYouGo;
      return rest;
    });
  }

  function updateBeforeYouGo(index: number, part: BeforeYouGoPart, text: string) {
    setBeforeYouGoRows((prev) => prev.map((row, i) => (i === index ? { ...row, [part]: text } : row)));
    showBeforeYouGoErrors(withoutBeforeYouGoError(beforeYouGoErrors, index, part));
  }

  /** "Add a row" (up to 5): focus goes to its label. */
  function addBeforeYouGoRow() {
    const next = beforeYouGoRows.length;
    setBeforeYouGoRows((prev) => [...prev, emptyBeforeYouGoRow()]);
    focusControl(beforeYouGoInputId(next, "label"));
  }

  /** A row's Remove: focus goes to the row that takes its place, else the one above, else Add a row. */
  function removeBeforeYouGoRow(index: number) {
    const rows = beforeYouGoRows.filter((_, i) => i !== index);
    setBeforeYouGoRows(rows);
    // Its errors go with it; the others are renumbered (validateBeforeYouGo on the rows left).
    showBeforeYouGoErrors(beforeYouGoErrorsAfterRemove(beforeYouGoErrors, rows, index));
    focusControl(rows.length > 0 ? beforeYouGoInputId(Math.min(index, rows.length - 1), "label") : BEFORE_YOU_GO_ADD_ID);
  }

  /** The days as typed, as a number (NaN when it isn't one: blank, or not a number). */
  function refundDaysNumber(): number {
    return refundDays.trim() === "" ? Number.NaN : Number(refundDays);
  }

  /**
   * The form as the API takes it, or null with the errors shown. `place`: the
   * suburb resolved (useVenuePlace's resolveForSave): a suburb the table
   * doesn't know, or one that couldn't be checked, is an error by the field,
   * and nothing is sent; a known one sends its state and zone with it.
   */
  function buildInput(place: VenueResolution): EventInput | null {
    const external = ticketingMode === "external";
    // A partly typed time or date reads as "": the inputs themselves say so (validity.badInput), never sent as none.
    const partial = {
      time: lastEntryRef.current?.validity.badInput === true,
      date: lastEntryDayRef.current?.validity.badInput === true,
    };
    setLastEntryPartial(partial);
    const nextErrors = draftErrors({
      title,
      description,
      beforeYouGo,
      venueName,
      venueAddress,
      place,
      start,
      end,
      lastEntry: {
        ...lastEntryTyped,
        timePartial: partial.time,
        datePartial: partial.date,
      },
      organiserMissing: isAdmin && !initial && !createdId && !organiser,
      isAdmin,
      platformManaged,
      ticketingMode,
      externalTicketUrl,
      externalPrice,
      externalFree,
      ticketTypes,
      refundPolicy,
      refundDays: refundDaysNumber(),
      ticketNote,
    });
    // The sections, checked as the API checks them: each input shows its own error, the summary has one entry.
    // Only the Manage page has them (the steps and the admin's editor don't, so no entry could point anywhere).
    if (manage) {
      const sectionCheck = validateEventSections(sectionInputs(sections), { ticketingMode });
      showSectionErrors(sectionCheck.errors);
      const sectionProblem = Object.values(sectionCheck.errors)[0];
      if (sectionProblem) nextErrors.sections = sectionProblem;
    }
    setErrors(nextErrors);
    // Each "Before you go" input shows its own error (the summary has the one entry, nextErrors.beforeYouGo).
    setBeforeYouGoErrors(validateBeforeYouGo(beforeYouGo)?.rows ?? []);
    if (Object.keys(nextErrors).length > 0) {
      // Focus the first field to fix (its error is read with it), and say how many there are by the buttons.
      focusFirstInvalid(nextErrors);
      const count = Object.keys(nextErrors).length;
      setStatus(`Not saved: ${count === 1 ? "1 field needs" : `${count} fields need`} fixing. The first one is focused.`);
      return null;
    }

    return eventInputFromForm({
      title,
      description,
      category,
      venueName,
      venueAddress,
      place,
      venue,
      start,
      end,
      external,
      ticketTypes,
      beforeYouGo,
      lastEntryTime,
      lastEntryTyped,
      manage,
      ageRestriction,
      sections,
      venueLocation,
      current,
      refundPolicy,
      refundDaysNumber,
      ticketNote,
      isAdmin,
      ticketingMode,
      externalTicketUrl,
      initial,
      externalFree,
      externalPrice,
    });
  }

  /** The event's details as a save sends them, to tell whether they changed since. */
  const sentDetails = (input: EventInput) => JSON.stringify([input, ticketingMode]);

  /**
   * Admin mode: creates the event, or saves the whole of it against the version being edited. After a photo or clip
   * step that got no answer, that version may be this editor's own unseen change, so it's read again first: with the
   * same details, it's the version to save against, and if nothing was edited here either there's nothing to save
   * again and the caller goes straight on to the photos. Different details are someone else's change: the version
   * stays as it was, and the save is refused as it should be.
   */
  async function adminSave(input: EventInput): Promise<AdminEventRecord> {
    const existingId = initial?.eventId ?? createdId;
    if (existingId) {
      let expected = version ?? "";
      const unanswered = unansweredStep.current;
      if (unanswered) {
        const now = await adminGetEvent(existingId, saveToken);
        unansweredStep.current = null;
        if (sameDetails(now, unanswered.record)) {
          setVersion(now.updatedAt);
          if (!publish && sentDetails(input) === unanswered.sent) return now;
          expected = now.updatedAt;
        }
      }
      const record = await adminUpdateEvent(
        existingId,
        {
          ...input,
          ticketingMode,
          expectedUpdatedAt: expected,
          publish,
          reason: reason.trim() || null,
        },
        saveToken,
      );
      setVersion(record.updatedAt);
      setBelowHeld(record.belowHeld ?? []);
      return record;
    }
    const record = await adminCreateEvent({ ...input, organiserId: organiser?.organiserId ?? "", publish }, saveToken);
    setCreatedId(record.eventId);
    setVersion(record.updatedAt);
    return record;
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Started by Submit for review (step 3), not Save draft.
    const publishing = publishAfterSave.current;
    publishAfterSave.current = false;
    if (publishing) setPublishRefusal(null);
    setSubmitError(null);
    setPayoutsError(null);
    showSessionExpired(false);
    setStatus(null);
    // Busy already: the suburb may need checking (the table loading), and the clip's check may
    // still be reading a file just chosen, which the save waits for.
    setSaving(true);
    const input = buildInput(await venue.resolveForSave());
    if (input && refuseOtherAccount()) {
      setSaving(false);
      if (publishing) setSubmitting(false);
      return;
    }
    const clipReady = await clip.validate();
    if (!input || !clipReady) {
      // The clip field says what's missing (the Event page step); a form error is shown and focused on its own step.
      if (input) showSection(1, "cover");
      setSaving(false);
      if (publishing) setSubmitting(false);
      return;
    }

    setConflict(false);
    setBelowHeld([]);
    /** Admin: the event itself, saved; what's left are its photos and clip. */
    let detailsSaved: AdminEventRecord | undefined;
    try {
      if (props.mode === "admin") {
        const note = reason.trim();
        let record = await adminSave(input);
        detailsSaved = record;
        setPublish(false);
        const onSaved = props.onSaved;
        record = await syncImage(record, adminUploadEventImage, adminDeleteEventImage, (id, change, token) => adminSetEventImageDisplay(id, change, token), (kept) => {
          setVersion(kept.updatedAt);
          setSavedRecord(kept);
          if (initial) onSaved(kept);
        });
        // Then the extra photos, one request each: those that went through are kept if a later one doesn't.
        record = await extraPhotos.sync(
          record,
          {
            add: (id, image, description) => adminAddEventExtraPhoto(id, image, description, saveToken),
            remove: (id, photoId) => adminRemoveEventExtraPhoto(id, photoId, saveToken),
          },
          setSavedRecord,
          (kept) => {
            if (initial) onSaved(kept);
          },
        );
        // A photo change bumps the event's version too: the next save is made against it.
        setVersion(record.updatedAt);
        // So does a clip change: the admin routes answer with the event, whose version is the next.
        record = await syncClip(record, adminClipRoutes(note), (kept) => {
          // The save is in the event's log with this note now.
          setReason("");
          if (initial) onSaved(kept);
        });
        setVersion(record.updatedAt);
        setSavedRecord(record);
        if (!initial) {
          // Reserved seating: on to the new event's seat map, to add the seats.
          router.push(
            reservedSeating
              ? seatMapHref(record.eventId, true)
              : `/admin/events/${encodeURIComponent(record.eventId)}/edit`,
          );
          return;
        }
        setReason("");
        props.onSaved(record);
      } else {
        const existingId = initial?.eventId ?? createdId;
        let record = existingId
          ? await updateEventDraft(existingId, input, saveToken)
          : await createEventDraft(input, saveToken);
        if (!existingId) {
          setCreatedId(record.eventId);
          track("organiser_event_created", {});
        }
        const onSaved = props.onSaved;
        record = await syncImage(record, uploadEventImage, deleteEventImage, (id, change, token) => setEventImageDisplay(id, change, token), (kept) => {
          setSavedRecord(kept);
          if (initial) onSaved(kept);
        });
        record = await syncClip(record, ORGANISER_CLIP_ROUTES, (kept) => {
          if (initial) onSaved(kept);
        });
        setSavedRecord(record);
        if (!initial) {
          if (publishing && !reservedSeating) {
            // Submit for review: sent in once saved. A refusal keeps the steps on screen (the draft exists now,
            // so the next try saves it again before sending it).
            try {
              const sent = await publishEvent(record.eventId, saveToken);
              if (sent.status === "published") track("organiser_event_published", { event_slug: sent.slug });
            } catch (err) {
              if (isLogoRequiredError(err)) {
                refuseWithoutLogo(true);
                return;
              }
              const code = publishConflictCode(err);
              if (code && code !== "payouts_required") {
                setPublishRefusal(code);
                if (code === "location_required") {
                  setErrors((prev) => ({
                    ...prev,
                    location: LOCATION_REQUIRED_TEXT,
                  }));
                  focusControl(VENUE_LOCATION_ID);
                } else {
                  focusPublish.current = "refusal";
                  showSection(3, "publish");
                }
                return;
              }
              throw err;
            }
          }
          // Reserved seating: on to the new draft's seat map, to lay out the seats.
          router.push(reservedSeating ? seatMapHref(record.eventId, false) : `/dashboard/${record.eventId}`);
          return;
        }
        props.onSaved(record);
      }
    } catch (err) {
      // Never clears title/description/tickets/etc. above — a failed save
      // (including an expired session) leaves the form exactly as typed.
      if (detailsSaved && isUnanswered(err)) unansweredStep.current = { sent: sentDetails(input), record: detailsSaved };
      handleError(err, "Couldn't save this event.");
    } finally {
      setSaving(false);
      if (publishing) setSubmitting(false);
    }
  }

  /**
   * The clip step, after the event and its photo were saved. If it doesn't finish (refused,
   * cancelled, or the session ran out), that saved record is kept here, so the photo and the
   * version are the server's, and `kept` gets it (to tell the page of an existing event, as a
   * save does); then the error goes on, so a new event isn't navigated to and nothing is submitted.
   */
  async function syncClip<R extends EventRecord>(record: R, routes: ClipRoutes<R>, kept: (record: R) => void): Promise<R> {
    try {
      return await clip.sync(record, routes);
    } catch (err) {
      setSavedRecord(record);
      kept(record);
      throw err;
    }
  }

  /**
   * A Google place was picked (VenuePlaceSearch): linked, and its name,
   * street address and suburb fill the fields that are empty or still say
   * what an earlier pick filled in (never over what the organiser typed).
   * An address rather than a venue ("170 Russell Street") has no name to
   * give: the venue name is left for the organiser (Round 2: the page said
   * the address twice), with a hint under it while it's empty; a name they
   * typed stays. A suburb the pick doesn't fill stays as typed, and the place
   * is linked to the suburb it was picked in: one changed while its details
   * loaded unlinks it at once (settleLinkedPlace), so a place is never saved
   * with another suburb.
   */
  function handlePicked({ suggestion, details, pickedIn }: PickedPlace) {
    const fillable = (value: string, last: string | undefined) => !value.trim() || value === last;
    const next = { ...prefilled };
    // Its street line, with nothing more after a comma than the picked place's own locality, is an address.
    const pickedPlace = details.locality ? { suburb: details.locality, state: details.state } : undefined;
    const addressOnly = Boolean(details.streetAddress && sameStreetLine(suggestion.primaryText, details.streetAddress, pickedPlace));
    let name = venueName;
    if (suggestion.primaryText && fillable(venueName, prefilled.venueName)) {
      name = addressOnly ? "" : suggestion.primaryText;
      setVenueName(name);
      next.venueName = name;
    }
    setVenueNameHint(addressOnly && !name.trim());
    if (details.streetAddress && fillable(venueAddress, prefilled.venueAddress)) {
      setVenueAddress(details.streetAddress);
      next.venueAddress = details.streetAddress;
    }
    // The suburb it belongs to: the one the pick fills in (as typed until the table has it), else the one it was picked in.
    let at = pickedIn;
    if (details.locality) {
      // As the suburb's own suggestions say it ("Fitzroy, VIC"); checked against the suburb table as typed text is.
      const suburb = details.state ? placeName(details.locality, details.state) : details.locality;
      if (fillable(venue.suburb, prefilled.suburb)) {
        venue.requestTable();
        venue.setSuburb(suburb);
        next.suburb = suburb;
        at = { text: suburb.trim() };
      }
    }
    setPrefilled(next);
    venueLocation.link(
      details.placeId,
      [suggestion.primaryText, suggestion.secondaryText].filter(Boolean).join(", "),
      at,
    );
    clearErrors("venueName", "venueAddress", "suburb", "state", "timeZone", "location");
  }

  /**
   * Organisers: publishing needs the venue's confirmed pin (the API refuses
   * it with `location_required` otherwise). Without one, it's said by the
   * venue and by the buttons, and the venue section is focused; true then.
   */
  function refuseWithoutPin(): boolean {
    // As the save will leave it: the pin on screen, or (searching after Change) the one kept.
    if (venueLocation.hasPin) return false;
    setPublishConfirm(false);
    setPublishRefusal("location_required");
    setErrors((prev) => ({ ...prev, location: LOCATION_REQUIRED_TEXT }));
    focusControl(VENUE_LOCATION_ID);
    return true;
  }

  /**
   * Organisers: Publish now, Send for review or Submit for review pressed while the picture publishing needs is still
   * uploading: refused here (never sent, which the API would refuse), said by the buttons, focused, the field under
   * it. Once the upload is over, the refusal goes (pictureBusyChange). True then.
   */
  function refuseWhileUploading(): boolean {
    if (!logoNeeded || !pictureBusy) return false;
    setPublishConfirm(false);
    setPublishRefusal("picture_uploading");
    focusPublish.current = "refusal";
    showSection(3, "publish");
    return true;
  }

  /**
   * Organisers: publishing needs a profile picture (the API refuses it with `logo_required` otherwise). Without one,
   * it's said by the buttons, focused, with the picture field under it to add one in place; true then. `refused`:
   * the API just said so. Not while one is uploading in the field (it's on its way: the question opens as usual).
   */
  function refuseWithoutLogo(refused = false): boolean {
    if (!refused && (!logoNeeded || pictureBusy)) return false;
    if (refused) {
      setLogoRefused(true);
      // The API knows better than a picture added here (removed since, in another tab): none, then.
      setPictureHere((picture) => (picture ? {} : picture));
    }
    setPublishConfirm(false);
    setPublishRefusal("logo_required");
    focusPublish.current = "refusal";
    showSection(3, "publish");
    return true;
  }

  /** Opens the question before publishing, Cancel focused (the safe choice). */
  function openPublishConfirm() {
    setSubmitError(null);
    setPublishRefusal(null);
    setStatus(null);
    if (refuseWithoutPin() || refuseWithoutLogo()) return;
    focusPublish.current = "cancel";
    setPublishConfirm(true);
  }

  /** Closes the question, back to Publish…. */
  function closePublishConfirm() {
    focusPublish.current = "open";
    setPublishConfirm(false);
  }

  /**
   * Organisers: publishes the event (POST /api/events/{id}/publish), which
   * puts it live now or sends it for review (lib/organiser-events.ts says
   * why), after saving what's on screen. What happened replaces the form.
   */
  async function handlePublish() {
    // Organisers only: an admin publishes from the save itself.
    if (!initial || props.mode === "admin") return;
    setSubmitError(null);
    setPayoutsError(null);
    setPublishRefusal(null);
    showSessionExpired(false);
    setStatus(null);
    if (refuseWithoutPin() || refuseWhileUploading() || refuseWithoutLogo()) return;
    // A picture saved after this is sent makes a refusal for want of one out of date (it's not "none" then).
    const picturesAtStart = pictureSaves.current;
    // Publish what's on screen, not the last save: unsaved edits are saved
    // first, and nothing is published if they don't validate.
    setSubmitting(true);
    const input = buildInput(await venue.resolveForSave());
    if (input && refuseOtherAccount()) {
      setSubmitting(false);
      return;
    }
    const clipReady = await clip.validate();
    if (!input || !clipReady) {
      // The first field to fix is focused: the question is over.
      if (!input) setPublishConfirm(false);
      else showSection(1, "cover");
      setSubmitting(false);
      return;
    }
    try {
      const saved = await updateEventDraft(initial.eventId, input, saveToken);
      const withImage = await syncImage(saved, uploadEventImage, deleteEventImage, (id, change, token) => setEventImageDisplay(id, change, token), (kept) => {
        setSavedRecord(kept);
        props.onSaved(kept);
      });
      // Waits for a clip upload a save already started, and never publishes without the clip.
      setSavedRecord(await syncClip(withImage, ORGANISER_CLIP_ROUTES, props.onSaved));
      const record: PublishedEvent = await publishEvent(initial.eventId, saveToken);
      setPublishConfirm(false);
      if (record.status === "published") {
        track("organiser_event_published", { event_slug: record.slug });
        setOutcome({ kind: "published", slug: record.slug });
      }
      else if (record.status === "pending_review") {
        // The API's reason when it gives one (only it knows some), else what this page can tell.
        const reason = apiReviewReason(record.reviewReason, record) ?? publishReviewReason(record, eventReviewRequired);
        setOutcome({ kind: "review", reason });
      }
      focusPublish.current = "outcome";
      setSavedRecord(record);
      props.onSaved(record);
    } catch (err) {
      if (isLogoRequiredError(err)) {
        if (pictureSaves.current !== picturesAtStart && latestPicture.current) {
          // The picture was saved meanwhile: not "none" (the field shows it), just too late for this try.
          setPublishConfirm(false);
          setPublishRefusal("picture_just_saved");
          focusPublish.current = "refusal";
          showSection(3, "publish");
        } else refuseWithoutLogo(true);
        return;
      }
      const code = publishConflictCode(err);
      if (code && code !== "payouts_required") {
        // It can't be published as it is: say why, focused, with the way on.
        setPublishConfirm(false);
        setPublishRefusal(code);
        if (code === "location_required") {
          // Said by the venue too, which is focused: that's where it's fixed.
          setErrors((prev) => ({ ...prev, location: LOCATION_REQUIRED_TEXT }));
          focusControl(VENUE_LOCATION_ID);
        } else {
          focusPublish.current = "refusal";
          showSection(3, "publish");
        }
      } else {
        if (isPayoutsRequiredError(err)) setPublishConfirm(false);
        handleError(err, "Couldn't publish this event.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  // ---- What the shell shows (docs/design/event-editor.md §5): all of it read from the form as it stands.
  const eventTimeZone = eventZone(timeZone);
  const startIso = startInstant(start, timeZone);
  const whenText = startIso ? `${formatEventDateShort(startIso, eventTimeZone)}, ${formatEventTime(startIso, eventTimeZone)}` : "";
  const organiserName = current?.organiserName ?? organiser?.displayName ?? props.organiserName ?? "Your organiser";
  const savedAt = current
    ? new Date(current.updatedAt).toLocaleTimeString("en-AU", {
        hour: "numeric",
        minute: "2-digit",
      })
    : undefined;
  const poster = assignPoster(current?.slug ?? current?.eventId ?? createdId ?? "new");
  const hasPhoto = Boolean(imageFile) || Boolean(savedRecord?.imageUrl && !imageRemoved);
  const hasClip = clip.state.file !== null || Boolean(clip.state.saved && !clip.state.removed);
  const clipShown = clipOpen || hasClip || Boolean(clip.state.saved) || clip.state.failures > 0;
  const clipBusy = clip.state.phase.kind === "uploading" || clip.state.phase.kind === "checking";
  const external = ticketingMode === "external";
  const { event: previewEvent, missing: previewMissing } = draftToPreviewEvent({
    eventId: current?.eventId ?? createdId ?? undefined,
    slug: current?.slug,
    title,
    description,
    beforeYouGo,
    category,
    suburb: venue.place ? venue.place.name : venue.suburb.trim(),
    state: venue.place?.state ?? initial?.state,
    timeZone,
    venueName,
    venueAddress,
    pin: venueLocation.pin,
    placeId: venueLocation.linked?.placeId,
    start,
    end,
    lastEntry: lastEntryTyped,
    organiserName,
    organiserLogoThumbUrl: current?.organiserLogoThumbUrl,
    imageUrl: photoUrl ?? undefined,
    imageFocus: photoUrl ? imageFocus : null,
    ticketTypes,
    ticketingMode,
    externalTicketUrl: isAdmin ? externalTicketUrl.trim() : initial?.externalTicketUrl,
    externalFree,
    externalPriceFromCents: ticketingMode === "external" ? parseExternalPriceFrom(externalPrice) : null,
    externalProvider: initial?.externalProvider,
    refundPolicy,
    refundDays: refundDaysNumber(),
    ageRestriction,
    sections: sectionInputs(sections),
  });
  // An external event has a price line only when the organiser gave a price.
  const price =
    ticketingMode === "sheltuh" || previewEvent.externalPriceFromCents !== undefined
      ? formatFeedPriceParts(previewEvent)
      : null;
  const eventStatus = current ? organiserEventStatus(current) : null;
  const summary = (
    <EditorSummary
      title={title}
      when={whenText}
      status={{
        label: eventStatus?.label ?? "Draft",
        tone: eventStatus?.tone ?? "neutral",
        notSaved: !current && !createdId,
      }}
      lastSaved={savedAt}
      poster={poster}
      imageUrl={photoUrl ?? undefined}
      imageFocus={photoUrl ? imageFocus : null}
      price={price}
      organiser={isAdmin ? `${current?.organiserName ?? organiser?.displayName ?? ""}${platformManaged ? " (platform-managed)" : ""}`.trim() || undefined : undefined}
    />
  );
  const previewButton = <PreviewButton event={previewEvent} missing={previewMissing} />;
  const previewPanel = <PreviewPanel event={previewEvent} missing={previewMissing} />;

  // ---- The Manage event page (layout="manage", Latte's FINAL frames 807:11475, 807:11533, 807:12470 and
  // 941:30939): its rows and settings, read from the form as it stands (components/dashboard/editor/manage/manage-summary.ts).
  const endIso = startInstant(end, timeZone);
  const published = current?.status === "published";
  const stage = current ? manageEventStage(current, openedAt) : "draft";
  // Never sent to Sheltüh: no page yet, nothing to count (frame 807:12470's disabled tabs and View event page).
  const neverSent = current?.status === "draft" && !current.ticketingLocked && !current.rejectionReason;
  const rowWhen = whenLine(startIso, endIso, eventTimeZone, venue.place?.state ?? initial?.state);
  const rowVenue = venueLine(venueName, venueAddress, venue.place ? venue.place.name : venue.suburb);
  const places = capacity(ticketTypes, current?.ticketsSold);
  const rowTickets = external
    ? `Tickets on ${initial?.externalProvider ?? "the organiser’s site"}`
    : ticketTypes.length === 0 || ticketTypes.every((ticket) => !ticket.name.trim())
      ? null
      : ticketTypesLine(ticketTypes.length, price?.amount ?? null);
  // No ticket named yet (a new event's blank one): no capacity to speak of either.
  const rowCapacity = rowTickets ? capacityLine(ticketTypes, current?.ticketsSold) : null;
  // Sheltüh asked for changes: the rows still missing what publishing needs carry the orange stroke (frame 807:11533).
  const flagMissing = stage === "changes_needed";
  const venueMissingAddress = Boolean(venueName.trim()) && !venueAddress.trim();
  const ticketKind = external
    ? "Another site"
    : ticketTypes.length === 0
      ? "None yet"
      : ticketTypes.every((ticket) => ticket.priceCents <= 0)
        ? "Free"
        : ticketTypes.every((ticket) => ticket.priceCents > 0)
          ? "Paid"
          : "Free + paid";
  const feeChoice = bookingFeeChoice(ticketTypes);
  const feeWord = {
    "buyer-pays": "Buyers pay",
    "organiser-absorbs": "You pay",
    mixed: "Mixed",
    none: "No fee",
  }[feeChoice];
  const typedRefundDays = refundDaysNumber();
  const refundWord =
    refundPolicy === "no_change_of_mind"
      ? "Only if cancelled"
      : isValidRefundDays(typedRefundDays)
        ? `Up to ${typedRefundDays} ${typedRefundDays === 1 ? "day" : "days"}`
        : "Up to … days";
  const eventPath = current ? encodeURIComponent(current.eventId) : "";
  // A live event's Manage page (Latte's frame 807:11475 is one): while it's on sale its description, category, Before you
  // go, the line on the ticket, the age restriction and the sections can change, saved at once with Save changes (PATCH
  // /events/{id}/live, no new review). Not once it's ended, nor for an organiser whose events Sheltüh checks first.
  const liveEdit = manage && published && !eventReviewRequired && !(endIso && Date.parse(endIso) <= openedAt);
  // The age restriction can only be relaxed once tickets have sold (the API refuses a stricter one, 409).
  const savedAge = current?.ageRestriction ?? null;
  const ageWord = ageRestriction ? AGE_RESTRICTION_LABELS[ageRestriction] : "Not set";
  const ageOptions = [
    // Clearing it loosens it (no restriction), so it's always allowed.
    { value: "", label: "Not set", disabled: places.sold > 0 && ageRestrictionTightens(savedAge, null) },
    ...AGE_RESTRICTIONS.map((code) => ({
      value: code,
      label: AGE_RESTRICTION_LABELS[code],
      disabled: places.sold > 0 && ageRestrictionTightens(savedAge, code),
    })),
  ];
  const publicPath = published && current?.slug ? `/events/${encodeURIComponent(current.slug)}` : null;
  // Who bought and who's coming: any event Sheltüh has seen, ticketed here (the Orders page lists none until it sells).
  const buyersOpen = !neverSent && !external;
  // The door: only a live event ticketed on Sheltüh (lib/organiser-events.ts organiserEventActions; any other is a 409).
  const doorOpen = published && !external;
  const manageTabs: ManageTab[] = current
    ? [
        {
          key: "insights",
          label: "Insights",
          href: neverSent ? undefined : `/dashboard/events/${eventPath}/analytics`,
        },
        {
          // The buyers, and everyone holding a ticket. How many tickets have sold is in the Insights box.
          key: "orders",
          label: "Orders",
          count: buyersOpen && insights.kind === "ready" ? insights.totals.orders : undefined,
          href: buyersOpen ? `/dashboard/events/${eventPath}/orders` : undefined,
        },
        {
          key: "check-in",
          label: "Check-in",
          href: doorOpen ? `/dashboard/${eventPath}/check-in` : undefined,
        },
      ]
    : [];

  /** "Copy event link" (More ⋯): the public page's address on the clipboard, said in the status line (or the address itself, to copy by hand). */
  function copyEventLink(path: string) {
    const url = new URL(path, window.location.origin).toString();
    if (!navigator.clipboard) {
      setStatus(`Copy this link: ${url}`);
      return;
    }
    navigator.clipboard.writeText(url).then(
      () => setStatus("Event link copied."),
      () => setStatus(`Couldn’t copy the link. Here it is: ${url}`),
    );
  }

  /** "Duplicate event" (More ⋯): a new draft from the event as saved, then its Manage page. */
  async function duplicateEvent() {
    if (!current) return;
    setStatus("Duplicating…");
    try {
      const copy = await createEventDraft(
        duplicateEventInput(current, () => crypto.randomUUID()),
        saveToken,
      );
      setStatus("Duplicated. Opening the copy…");
      router.push(`/dashboard/${encodeURIComponent(copy.eventId)}`);
    } catch (err) {
      setStatus(err instanceof ApiError ? `Couldn’t duplicate it: ${err.message}` : "Couldn’t duplicate it. Try again.");
    }
  }

  /** "Download attendee list" (More ⋯): the event's orders as CSV (names and emails), as the Orders page exports them. */
  async function downloadAttendees() {
    if (!current) return;
    setStatus("Preparing the attendee list…");
    try {
      saveBlob(await downloadEventOrdersCsv(current.eventId, getToken), `sheltuh-${current.slug || current.eventId}-orders.csv`);
      setStatus("Attendee list downloaded.");
    } catch (err) {
      setStatus(err instanceof ApiError ? `Couldn’t download it: ${err.message}` : "Couldn’t download it. Try again.");
    }
  }

  const moreMenu = (
    <ManageMoreMenu
      setPreviewOpen={setPreviewOpen}
      publicPath={publicPath}
      copyEventLink={copyEventLink}
      current={current}
      eventPath={eventPath}
      duplicateEvent={duplicateEvent}
      buyersOpen={buyersOpen}
      downloadAttendees={downloadAttendees}
      external={external}
      published={published}
      setPanel={setPanel}
      locked={locked}
      saving={saving}
      onSave={() => formRef.current?.requestSubmit()}
    />
  );
  // A live event's own page; before it has one, the preview (a draft never sent has none: drawn disabled).
  const viewButton = publicPath ? (
    <Link href={publicPath} className={manageButtonClass("outline")}>
      View event page
    </Link>
  ) : neverSent ? (
    <button type="button" aria-disabled="true" aria-describedby="view-page-note" className={manageButtonClass("outline")}>
      View event page
      <span id="view-page-note" className="sr-only">
        Your event page shows once it&rsquo;s live. Preview it from More.
      </span>
    </button>
  ) : (
    <button type="button" aria-haspopup="dialog" onClick={() => setPreviewOpen(true)} className={manageButtonClass("outline")}>
      View event page
    </button>
  );
  const previewSheet = (
    <PreviewSheet event={previewEvent} missing={previewMissing} open={previewOpen} onClose={() => setPreviewOpen(false)} />
  );

  /** A panel's close (however it closed): it's no longer open, unless another has been opened meanwhile. */
  function closePanel(name: ManagePanel) {
    return () => setPanel((open) => (open === name ? null : open));
  }

  /**
   * The field rows (frames: "Field · calendar" to "Field · host"): each opens its editor while the event can be
   * edited. Once it's live only the tickets can change (more released, the order they open in): those rows open that.
   */
  function manageFieldRows(editable: boolean) {
    return (
      <ManageFieldRows
        editable={editable}
        setPanel={setPanel}
        published={published}
        external={external}
        rowWhen={rowWhen}
        flagMissing={flagMissing}
        rowVenue={rowVenue}
        venueMissingAddress={venueMissingAddress}
        rowCapacity={rowCapacity}
        rowTickets={rowTickets}
        organiserName={organiserName}
      />
    );
  }

  const settingsPanel = (
    <ManageSettingsPanel
      panel={panel}
      closePanel={closePanel}
      ageWord={ageWord}
      external={external}
      feeWord={feeWord}
      refundWord={refundWord}
      locked={locked}
      published={published}
    />
  );

  // The saved event's promo codes, live or not. Its requests and forms are its own, so it's never put in the event's form.
  const promoCodesPanel =
    manage && !external && current && current.ticketingMode !== "external" ? (
      <EditorPanel
        name="promo-codes"
        open={panel === "promo-codes"}
        onClose={closePanel("promo-codes")}
        title="Promo codes"
        note={null}
        doneVariant="outline"
      >
        <PromoCodesPanel event={current} open={panel === "promo-codes"} getToken={getToken} />
      </EditorPanel>
    ) : null;

  /**
   * The settings beside the rows. `editable`: a draft's (every setting opens its editor); `live`: a live event's, whose age
   * restriction can still change (the rest open what can be done instead).
   */
  function manageOptions(editable: boolean, live = false) {
    return (
      <ManageOptions
        editable={editable}
        live={live}
        photoUrl={photoUrl}
        published={published}
        current={current}
        poster={poster}
        imageFocus={imageFocus}
        title={title}
        setPanel={setPanel}
        hasPhoto={hasPhoto}
        ticketKind={ticketKind}
        external={external}
        feeChoice={feeChoice}
        chooseFeePolicy={chooseFeePolicy}
        feeWord={feeWord}
        promoCodesPanel={promoCodesPanel}
        refundWord={refundWord}
        errors={errors}
        clearErrors={clearErrors}
        places={places}
        ageRestriction={ageRestriction}
        setAgeRestriction={setAgeRestriction}
        ageOptions={ageOptions}
        ageWord={ageWord}
        saveToken={saveToken}
        saving={saving}
        submitting={submitting}
        setVersion={setVersion}
        eventPath={eventPath}
        insights={insights}
        neverSent={neverSent}
      />
    );
  }

  // A live event's panels: its tickets (more released, the order they open in), why its date and venue can't change
  // here, and messaging its ticket holders. On its Manage page whether or not it can still be edited.
  // `ticketNote`: the line on the ticket, while it can still change (a live event that can be edited).
  /**
   * A release or a release-order change moves the event's version on the server (not through this form): the event is
   * read again so the next Save changes is made against it. If the read fails, that save is refused as changed
   * meanwhile and says to reload, so nothing is lost.
   */
  async function catchUpAfterTicketChange() {
    if (!current || props.mode === "admin") return;
    try {
      setSavedRecord(await getMyEvent(current.eventId, getToken));
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
    }
  }

  function liveManagePanels(ticketNote: ReactNode = null) {
    return (
      <LiveManagePanels
        ticketNote={ticketNote}
        published={published}
        current={current}
        panel={panel}
        closePanel={closePanel}
        getToken={getToken}
        catchUpAfterTicketChange={catchUpAfterTicketChange}
        rowWhen={rowWhen}
        rowVenue={rowVenue}
      />
    );
  }

  /** "+ Link", "+ Lineup", "+ Playlist" (frame 807:11475, "Add more": the 48px outlined buttons), then Show more. */
  function addMoreRow(showMoreButton: ReactNode) {
    return <AddMoreRow showMoreButton={showMoreButton} sections={sections} addSection={addSection} />;
  }

  /** The sections added (each a row that opens its panel), then "More to say? + New section" (frame: "New section"). */
  function sectionRows() {
    return <SectionRows sections={sections} sectionErrors={sectionErrors} setPanel={setPanel} addSection={addSection} />;
  }

  /** Each section's panel: its fields, and Remove this section. Kept mounted (EditorPanel), as the other panels are. */
  const sectionPanels = (
    <SectionPanels
      sections={sections}
      panel={panel}
      closePanel={closePanel}
      sectionErrors={sectionErrors}
      changeSection={changeSection}
      removeSection={removeSection}
    />
  );

  if (locked && !liveEdit) {
    const lockedNotice = outcome ? (
      <PublishOutcomeView outcome={outcome} ref={outcomeRef} />
    ) : manage ? (
      // The Manage page draws no notice (the stage pill says Live or In review): a screen reader still hears why
      // nothing here can be changed.
      <div className="sr-only">
        <h2>{published ? "Published" : "In review"}</h2>
        <p>
          This event can&rsquo;t be edited while it&rsquo;s {published ? "published" : "in review"}.
          {published ? " To change it, contact Sheltüh." : " Sheltüh is checking it before it goes live."}
        </p>
      </div>
    ) : (
      // The same words as the dashboard's status badge (lib/organiser-events.ts) and the Events tab's pill.
      <div className="rounded-card border border-foreground bg-card p-4 text-foreground sm:p-5">
        <h2 className="font-heading text-xl">{published ? "Published" : "In review"}</h2>
        <p className="mt-2 text-sm text-muted">
          This event can&rsquo;t be edited while it&rsquo;s {published ? "published" : "in review"}.
        </p>
      </div>
    );
    const livePanels = published && current && (
      <>
        <ReleaseTicketsPanel event={current} getToken={getToken} />
        <TicketLockPanel event={current} getToken={getToken} />
        <MessageHoldersPanel event={current} getToken={getToken} />
      </>
    );
    if (manage && current) {
      return (
        <>
          <ManageEventLayout
            topBar={
              <ManageTopBar
                stage={stage}
                actions={
                  <>
                    {viewButton}
                    {moreMenu}
                  </>
                }
              />
            }
            notices={
              <>
                {lockedNotice}
                {/* Always rendered, so it's announced when its text changes (Copy event link, Duplicate event). */}
                <p role="status" className="body-s text-foreground empty:sr-only">
                  {status}
                </p>
              </>
            }
            tabs={<ManageTabs eventId={current.eventId} tabs={manageTabs} />}
            editor={
              <>
                <TitleBlock
                  title={<h2 className={MANAGE_TITLE_CLASS}>{title.trim() || "Untitled event"}</h2>}
                  category={<CategoryChips value={category} readOnly />}
                />
                {manageFieldRows(false)}
                {current.beforeYouGo && current.beforeYouGo.length > 0 && (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        aria-expanded={showMore}
                        aria-controls="event-essentials"
                        onClick={() => setShowMore(!showMore)}
                        className={`${BODY_S_STRONG} inline-flex min-h-12 items-center text-foreground underline-offset-4 hover:underline`}
                      >
                        {showMore ? "Show less" : "Show more"}
                      </button>
                    </div>
                    <div
                      id="event-essentials"
                      hidden={!showMore}
                      className="rounded-control border-control border-surface-border px-6 py-4"
                    >
                      <BeforeYouGo items={current.beforeYouGo} />
                    </div>
                  </>
                )}
                {description.trim() && (
                  <div
                    data-description=""
                    className="min-h-36 rounded-control border-control border-surface-border px-6 py-4 text-base leading-[1.3] tracking-[-0.0075em] break-words whitespace-pre-line text-foreground sm:text-lg"
                  >
                    <span className="sr-only">Description: </span>
                    <FormattedText text={description} />
                  </div>
                )}
              </>
            }
            options={manageOptions(false)}
            panels={
              <>
                {liveManagePanels()}
                {settingsPanel}
                {promoCodesPanel}
              </>
            }
          />
          {previewSheet}
        </>
      );
    }
    return (
      <EditorShell
        rail={
          <>
            {summary}
            <div className={`flex justify-end ${previewBesideFrom}`.trim()}>{previewButton}</div>
          </>
        }
        preview={previewPanel}
      >
        {lockedNotice}
        {livePanels}
      </EditorShell>
    );
  }

  /** A field's error wiring: aria-invalid, and aria-describedby pointing at its error, while it has one. */
  function invalidProps(key: string) {
    return invalidPropsOf(errors, key);
  }

  // An external event's optional "Price from (A$)": the organiser's own price, shown as "From A$x".
  const priceFromField = <PriceFromField externalPrice={externalPrice} setExternalPrice={setExternalPrice} errors={errors} clearErrors={clearErrors} />;

  /** A field's error message, with the id invalidProps points at. */
  function fieldError(name: string) {
    return fieldErrorOf(errors, name);
  }

  /** Shows a step the person chose (the rail, Next, Back): its title is scrolled to and focused, which announces it. */
  function goToStep(next: EditorStep) {
    if (next === step) return;
    focusStepTitle.current = true;
    setStep(next);
  }

  /** Focuses a control, on its own step: at once when that's showing, else once the step has rendered. */
  function jumpTo(id: string) {
    if (manage) {
      // On the Manage event page: at once when it's on the page or in the open panel, else once its panel has opened.
      const spot = manageSpot(id);
      if (spot.panel === panel && (!spot.essentials || showMore)) document.getElementById(id)?.focus();
      else focusControl(id);
      return;
    }
    const target = stepOfControlId(id);
    if (target === step) document.getElementById(id)?.focus();
    else focusControl(id);
  }

  /** Where each field's error is focused (the summary and the checklist jump there). */
  function controlForKey(key: string): string | null {
    switch (key) {
      case "suburb":
      case "state":
        return VENUE_SUBURB_ID;
      case "timeZone":
        return zoneChoice ? VENUE_TIME_ZONE_ID : VENUE_SUBURB_ID;
      case "location":
        return VENUE_LOCATION_ID;
      case "start":
        return start.date ? "start-time" : "start-date";
      case "end":
        return end.date ? "end-time" : "end-date";
      case "ticketTypes":
        return "add-ticket-type";
      case "image":
        return "event-image";
      case "extraPhotos":
        return EXTRA_PHOTOS_INPUT_ID;
      case "reason":
        return "admin-reason";
      case "refundPolicy":
        return null;
      case "beforeYouGo":
        return beforeYouGoTarget(beforeYouGoErrors);
      case "ageRestriction":
        return AGE_SELECT_ID;
      case "sections":
        return sectionsTarget() || null;
      default:
        return key;
    }
  }

  /** The summary's link for a field: its step is shown, then the control (the refund policy's is its chosen option). */
  function jumpToKey(key: string) {
    if (key === "refundPolicy") {
      if (manage ? panel === "refunds" : step === 2) refundChoiceRef.current?.focus();
      else {
        focusRefund.current = "choice";
        showSection(2, "refunds");
      }
      return;
    }
    const id = controlForKey(key);
    if (id) jumpTo(id);
  }

  const errorItems: ErrorSummaryItem[] = orderedErrorKeys(Object.keys(errors), ticketTypes.length).map((key) => {
    const known = errorFieldLabel(key) !== key;
    return {
      key,
      step: stepOfErrorKey(key),
      field: errorFieldLabel(key),
      message: errors[key],
      jump: known ? () => jumpToKey(key) : undefined,
    };
  });
  const errorCounts: Record<EditorStep, number> = { 1: 0, 2: 0, 3: 0 };
  for (const key of Object.keys(errors)) errorCounts[stepOfErrorKey(key)] += 1;

  // The form as it stands, checked the way a save checks it (never shown or enforced from here).
  const problems = draftErrors({
    title,
    description,
    beforeYouGo,
    venueName,
    venueAddress,
    place: venue.place
      ? { kind: "found", place: venue.place }
      : venue.suburb.trim()
        ? { kind: "unknown", message: "Check the suburb." }
        : { kind: "empty" },
    start,
    end,
    lastEntry: {
      ...lastEntryTyped,
      timePartial: lastEntryPartial.time,
      datePartial: lastEntryPartial.date,
    },
    organiserMissing: false,
    isAdmin,
    platformManaged,
    ticketingMode,
    externalTicketUrl,
    externalPrice,
    externalFree,
    ticketTypes,
    refundPolicy,
    refundDays: refundDaysNumber(),
    ticketNote,
  });
  const complete = {
    1: stepComplete(1, problems, venueLocation.hasPin),
    2: stepComplete(2, problems, venueLocation.hasPin),
  };

  const ticketProblem = Object.keys(problems).find((key) => key === "ticketTypes" || key.startsWith("ticket-") || key === "externalTicketUrl" || key === "externalPriceFromCents");
  // Typed but not publishable: it has ended already (the server refuses `event_ended`), or ends before it starts.
  const dateProblem =
    startIso && endIso && Date.parse(endIso) <= Date.parse(startIso)
      ? "The end must be after the start"
      : endIso && Date.parse(endIso) <= openedAt
        ? "This event has already ended"
        : null;
  // What publishing still needs, and nothing else: no row for what's done, or optional.
  const checklist = publishChecklist({
    problems,
    venueLocation,
    dateProblem,
    start,
    end,
    ticketProblem,
    controlForKey,
    external,
    payoutsNeeded,
    payoutsError,
    showPicture,
    logoNeeded,
  });

  const stepIntro: Record<EditorStep, { title: string; intro?: ReactNode }> = {
    1: { title: "Build your event page" },
    2: { title: "Add tickets" },
    3: {
      title: "Publish",
      intro: removed ? (
        "It goes to Sheltüh for review again before it goes live."
      ) : reviewReason ? (
        PUBLISH_REVIEW_REASON_TEXT[reviewReason]
      ) : undefined,
    },
  };

  // ---- The form's parts, each rendered once: in its step's panel (the three steps), or where the Manage event
  // page puts it (the page itself, or the panel its row opens).
  const clipElsewhere = manage ? panel !== "cover" : step !== 1;
  function showClip() {
    if (manage) setPanel("cover");
    else goToStep(1);
  }
  const stepsRejectionNote = (
    <>
      {(initial?.status === "rejected" || initial?.status === "draft") && initial.rejectionReason && (
        // Sheltüh's note: why it was rejected, or why it was taken off the site (a draft with a note).
        <div className="border-l-2 border-danger px-4 py-3 text-sm text-foreground">
          <p className="font-medium">
            {initial.status === "rejected"
              ? "Not approved — reviewer note:"
              : isAdmin
                ? "Unpublished — note to the organiser:"
                : "Taken off Sheltüh — note from Sheltüh:"}
          </p>
          <p className="mt-1 break-words whitespace-pre-wrap text-muted">{initial.rejectionReason}</p>
          {!isAdmin && (
            <p className="mt-2 text-muted">When you send it for review again, a person at Sheltüh checks it before it goes live.</p>
          )}
        </div>
      )}
    </>
  );
  // The Manage page's Publish panel is a modal dialog (the page behind it inert): while it's open, the expired-session
  // sign-in is in it (its picture field's upload, or its own Publish now, found the session expired), so it can be used.
  const reauthInPublishPanel = manage && panel === "publish";
  const reauthNotice = submitError && sessionExpired && (
    <div role="alert" className="border-l-2 border-danger px-4 py-3 text-sm text-foreground">
      <p>{submitError}</p>
      {reauthForm ? (
        <InlineReauth
          expectedAccount={owner}
          onSignedIn={() => {
            showSessionExpired(false);
            setSubmitError(null);
            setStatus(signedInAgainMessage("save"));
            if (reauthInPublishPanel) {
              // Still in the Publish panel: back to its question, or Publish….
              focusPublish.current = publishConfirm ? "cancel" : "open";
              return;
            }
            // A live event has no title field here: its Save changes, then.
            (manage ? (document.getElementById("title") ?? document.getElementById(LIVE_SAVE_ID)) : saveRef.current)?.focus();
          }}
        />
      ) : (
        <p>Sign in again with the form below (under Trending), then save again.</p>
      )}
    </div>
  );
  const alerts = (
    <>
      {conflict && (
        <div role="alert" className="border-l-2 border-danger px-4 py-3 text-sm text-foreground">
          <p className="font-medium">Someone else changed this event since you opened it.</p>
          <p className="mt-1 text-muted">
            Your changes haven&rsquo;t been saved. Reload to see the latest version, then make your changes again (reloading discards what
            you&rsquo;ve typed here).
          </p>
          {onReload ? (
            <button type="button" onClick={onReload} className="btn btn-outline btn-sm mt-3 w-fit">
              Reload latest version
            </button>
          ) : (
            !isAdmin && (
              <button type="button" onClick={() => window.location.reload()} className="btn btn-outline btn-sm mt-3 w-fit">
                Reload latest version
              </button>
            )
          )}
        </div>
      )}

      {belowHeld.length > 0 && (
        <div role="alert" className="border-l-2 border-danger px-4 py-3 text-sm text-foreground">
          <p className="font-medium">Saved, but some buyers paying now may miss out.</p>
          <ul className="mt-1 text-muted">
            {belowHeld.map((t) => (
              <li key={t.ticketTypeId}>
                {t.name}: {t.quantityAvailable} available, with {t.sold} sold and {t.held} held in checkouts.
              </li>
            ))}
          </ul>
          <p className="mt-1 text-muted">
            Whoever pays first gets what&rsquo;s left; the others are refunded in full. To avoid that, raise the quantity again.
          </p>
        </div>
      )}
      {!reauthInPublishPanel && reauthNotice}
      {submitError && !sessionExpired && (
        <p role="alert" className="text-sm text-danger error-icon">
          {submitError}
        </p>
      )}

      {/* Always rendered (never display:none), so it's announced when its text changes. */}
      <p role="status" className="text-sm text-foreground empty:sr-only">
        {status}
      </p>

      {/* The clip is sent while the person is on another step (or the cover's panel is closed): its progress is said here too (the clip field, with Cancel, is with the photo). */}
      {clipField && (
        // Out of the layout while there's nothing to say (sr-only), so the column's gap doesn't count it; never
        // display:none, so the live line is still announced when it fills.
        <div className={clipElsewhere && clipBusy ? "flex flex-wrap items-center gap-x-3" : "sr-only"}>
          <p aria-live="polite" className="text-sm text-foreground empty:hidden">
            {clipElsewhere && clipBusy ? clipStatusText(clip.state) : ""}
          </p>
          {clipElsewhere && clipBusy && (
            <button type="button" onClick={showClip} className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">
              Show clip
            </button>
          )}
        </div>
      )}

      <ErrorSummary items={errorItems} flat={manage} />
    </>
  );
  const adminOrganiserCard = (
    <AdminOrganiserCard
      isAdmin={isAdmin}
      initial={initial}
      createdId={createdId}
      current={current}
      organiser={organiser}
      setOrganiser={setOrganiser}
      platformManaged={platformManaged}
      saveToken={saveToken}
      errors={errors}
      setErrors={setErrors}
    />
  );
  const photoFields = (
    <>
      <EventImageField
        getToken={getToken}
        existingUrl={savedRecord?.imageUrl}
        pending={imageFile}
        onPendingChange={(image) => changePending(image, savedRecord)}
        removed={imageRemoved}
        onRemovedChange={(removedNow) => changeRemoved(removedNow, savedRecord)}
        focus={imageFocus}
        onFocusChange={changeFocus}
        bannerFit={bannerFit}
        onBannerFitChange={changeBannerFit}
        // Publishing sends the focus and fit it started with: neither changes until it's done (or failed).
        locked={submitting}
        onLockedPick={setStatus}
        error={errors.image}
        poster={poster}
        title={title}
        onPreviewUrl={setPhotoUrl}
      >
        {clipField && !clipShown && (
          <button
            type="button"
            aria-expanded={false}
            aria-controls="event-clip-section"
            onClick={() => setClipOpen(true)}
            className={TEXT_LINK}
          >
            Add a short clip (optional)
          </button>
        )}
      </EventImageField>
      {isAdmin && (
        <EventExtraPhotosField
          getToken={getToken}
          saved={(savedRecord as AdminEventRecord | null)?.extraPhotos ?? []}
          state={extraPhotos}
          // Extra photos go beside a main one: with none, the first is "Choose a photo" above.
          canAdd={hasPhoto}
          locked={saving}
          error={errors.extraPhotos}
          onChange={() => clearErrors("extraPhotos")}
        />
      )}
      {clipField && (
        // Opened by "Add a short clip (optional)" (or there's a clip already, or a step of it failed);
        // hidden, never unmounted, so a clip on its way up stays put.
        <div id="event-clip-section" hidden={!clipShown} className="border-t border-surface-border pt-4">
          <EventClipField
            draft={clip}
            getToken={getToken}
            canUpload={clipsOn}
            eventId={initial?.eventId ?? createdId ?? undefined}
            // The upload stopped: save again (the event, then the clip).
            onRetry={() => formRef.current?.requestSubmit()}
          />
        </div>
      )}
    </>
  );
  const titleField = (
    <>
      <div className="flex flex-col gap-2">
        <label htmlFor="title" className={FORM_LABEL}>
          Event name
        </label>
        <input id="title" value={title} {...invalidProps("title")} onChange={(e) => setTitle(e.target.value)} className={FORM_INPUT} />
        {fieldError("title")}
      </div>
    </>
  );
  const descriptionField = (
    <>
      {/* The formatting bar shows while it's being written (its shortcuts always work). */}
      <div className="group/description flex flex-col gap-2">
        <label htmlFor="description" className={FORM_LABEL}>
          Short description
        </label>
        {/* Bold, italic and underline, stored as markers in the text (lib/formatted-text.ts). */}
        <div className="hidden group-focus-within/description:block">
          <FormattingToolbar controls="description" formatting={descriptionFormatting} />
        </div>
        <textarea
          ref={descriptionRef}
          id="description"
          rows={4}
          value={description}
          {...invalidProps("description")}
          aria-describedby={errors.description ? `description-hint ${errorId("description")}` : "description-hint"}
          onChange={(e) => setDescription(e.target.value)}
          onKeyDown={descriptionFormatting.onKeyDown}
          className={`${FORM_INPUT} field-sizing-content min-h-24 resize-none`}
        />
        <p id="description-hint" className={FORM_HINT}>
          Shown under the title. 2–3 sentences.{" "}
          <span className="sr-only">{formattingHint(descriptionFormatting.apple)}</span>
        </p>
        {fieldError("description")}
      </div>
    </>
  );
  const beforeYouGoField = (
    <>
      {/* Optional: the organiser's short rows for the event page's "The essentials." (components/events/BeforeYouGo.tsx). */}
      <BeforeYouGoFields
        rows={beforeYouGoRows}
        errors={beforeYouGoErrors}
        // The API's message (or the list's), when no input has an error of its own to show it by.
        groupError={firstBeforeYouGoError(beforeYouGoErrors) ? undefined : errors.beforeYouGo}
        onChange={updateBeforeYouGo}
        onRemove={removeBeforeYouGoRow}
        onAdd={addBeforeYouGoRow}
      />
    </>
  );
  const venueFields = (
    <VenueFields
      venueLocation={venueLocation}
      saveToken={saveToken}
      handlePicked={handlePicked}
      venueName={venueName}
      setVenueName={setVenueName}
      venueAddress={venueAddress}
      setVenueAddress={setVenueAddress}
      venue={venue}
      errors={errors}
      clearErrors={clearErrors}
      venueNameHint={venueNameHint}
      setVenueNameHint={setVenueNameHint}
      start={start}
      timeZone={timeZone}
      zoneChoice={zoneChoice}
    />
  );
  const dateFields = (
    <DateFields
      zoneName={zoneName}
      start={start}
      setStart={setStart}
      end={end}
      setEnd={setEnd}
      errors={errors}
      clearErrors={clearErrors}
      manage={manage}
      showLastEntry={showLastEntry}
      setShowLastEntry={setShowLastEntry}
      lastEntryDated={lastEntryDated}
      lastEntryTime={lastEntryTime}
      setLastEntryTime={setLastEntryTime}
      lastEntryDay={lastEntryDay}
      setLastEntryDay={setLastEntryDay}
      lastEntryClearable={lastEntryClearable}
      setLastEntryPartial={setLastEntryPartial}
      lastEntryRef={lastEntryRef}
      lastEntryDayRef={lastEntryDayRef}
      lastEntryClearRef={lastEntryClearRef}
      ticketingMode={ticketingMode}
      zoneNote={zoneNote}
    />
  );
  const adminTicketingCard = (
    <AdminTicketingCard
      isAdmin={isAdmin}
      ticketingMode={ticketingMode}
      setTicketingMode={setTicketingMode}
      externalTicketUrl={externalTicketUrl}
      setExternalTicketUrl={setExternalTicketUrl}
      externalFree={externalFree}
      setExternalFree={setExternalFree}
      errors={errors}
      priceFromField={priceFromField}
    />
  );
  const externalTicketsCard = (
    <>
      {!isAdmin && external && (
        <EditorCard title="Tickets">
          <div className="text-sm text-foreground">
            <p className="font-medium">Tickets are sold on {initial?.externalProvider ?? "the organiser’s site"}</p>
            <p className="mt-1 break-all text-muted">{initial?.externalTicketUrl}</p>
          </div>
          {!externalFree && <div className="mt-3">{priceFromField}</div>}
        </EditorCard>
      )}
    </>
  );
  const seatingCard = (
    <>
      {ticketingMode === "sheltuh" && (
        <EditorCard titled={false}>
          <SeatingChoiceField
            value={seatingChoice}
            onChange={setSeatingChoice}
            event={initial}
            admin={isAdmin}
            locked={!isAdmin && initial?.ticketingLocked === true}
            legendClassName={SECTION_TITLE}
          />
        </EditorCard>
      )}
    </>
  );
  // Always one of the two, even with only free tickets (the organiser's choice for paid ones); none only when the paid
  // tickets differ, which the card says.
  const feeValue = bookingFeeControlValue(ticketTypes, feePolicyChoice);
  // Who pays the booking fee, for every ticket at once, and the fee's one explanation. `example`: a ticket's price as
  // buyers see it (the steps, where a ticket's own line is folded away with it).
  const bookingFeeCard = (example: ReactNode = null) =>
    ticketingMode === "sheltuh" && (
      <EditorCard title="Booking fee" helper={`${describeBookingFeeShort()} per paid ticket. Free tickets are free.`} helperId="booking-fee-helper">
        <Segmented
          name="bookingFee"
          legend="Who pays the booking fee"
          value={feeValue}
          options={[
            { value: "buyer-pays", label: "Buyer pays" },
            { value: "organiser-absorbs", label: "I absorb it" },
          ]}
          onChange={chooseFeePolicy}
          describedBy={feeValue ? "booking-fee-helper" : "booking-fee-helper booking-fee-mixed"}
        />
        {!feeValue && (
          <p id="booking-fee-mixed" className={FORM_HINT}>
            Your ticket types differ. Choose one to use it for them all.
          </p>
        )}
        {example}
      </EditorCard>
    );
  const ticketTypesCard = (
    <TicketTypesCard
      ticketingMode={ticketingMode}
      ticketTypes={ticketTypes}
      setTicketTypes={setTicketTypes}
      newTicketFeePolicy={newTicketFeePolicy}
      errors={errors}
      groupsEnabled={groupsEnabled}
      reservedSeating={reservedSeating}
      addGroupTicket={addGroupTicket}
      payoutsNeeded={payoutsNeeded}
      isAdmin={isAdmin}
      savedRecord={savedRecord}
      initial={initial}
      feesDiffer={feesDiffer}
      updateTicket={updateTicket}
      removeTicket={removeTicket}
    />
  );
  const ticketNoteCard = (
    <TicketNoteCard ticketingMode={ticketingMode} ticketNote={ticketNote} setTicketNote={setTicketNote} errors={errors} clearErrors={clearErrors} />
  );
  const refundCard = (
    <>
      {ticketingMode === "sheltuh" && (
        <EditorCard titled={false}>
          <RefundPolicyField
            policy={refundPolicy}
            onPolicyChange={(policy) => {
              setRefundPolicy(policy);
              clearRefundErrors();
            }}
            days={refundDays}
            onDaysChange={(days) => {
              setRefundDays(days);
              clearRefundErrors();
            }}
            policyError={errors.refundPolicy}
            daysError={errors.refundDays}
            savedTerms={savedRecord ?? initial}
            startsAt={startInstant(start, timeZone)}
            timeZone={timeZone}
            admin={isAdmin}
            checkedRef={refundChoiceRef}
            daysRef={refundDaysRef}
            legendClassName={SECTION_TITLE}
          />
        </EditorCard>
      )}
    </>
  );
  /**
   * The organiser's picture was added or removed in the editor's field. Every useOrganiser on the page has been told
   * (announceOrganiserChange), so `organiserHasLogo` follows; the editor goes by its own field from now on either way
   * (a page that didn't know, or a refusal that said there was none). A picture added clears the refusal that asked
   * for it (the field, a sibling, stays put).
   */
  function pictureSaved(record: OrganiserRecord) {
    pictureSaves.current += 1;
    latestPicture.current = record.logoUrl;
    setPictureHere({ logoUrl: record.logoUrl });
    if (!record.logoUrl) return;
    leavePictureRefusal(["logo_required", "picture_just_saved"]);
    setPublishRefusal((refusal) => (refusal === "logo_required" || refusal === "picture_just_saved" ? null : refusal));
    setPictureError(null);
  }
  /** The picture field started or finished an upload (or a removal): once it's over, "still uploading" goes. */
  function pictureBusyChange(busy: boolean) {
    setPictureBusy(busy);
    if (busy) return;
    leavePictureRefusal(["picture_uploading"]);
    setPublishRefusal((refusal) => (refusal === "picture_uploading" ? null : refusal));
  }
  /**
   * A picture refusal of one of these kinds is about to go: if it has focus, focus goes on to Publish… (a saved draft),
   * else to the picker, never to the page. Read from the page (the field's callbacks can be from an earlier render).
   */
  function leavePictureRefusal(kinds: PublishRefusalCode[]) {
    const refusal = publishRefusalRef.current;
    if (!refusal || !refusal.contains(document.activeElement)) return;
    if (!kinds.some((kind) => refusal.dataset.refusal === kind)) return;
    if (initial) focusPublish.current = "open";
    else focusPicture.current = true;
  }
  /**
   * The picture field's upload found the session expired: the editor's own sign-in (which keeps the event; in the
   * Publish panel while that's open), not a link away, its password focused.
   */
  function pictureSessionExpired() {
    showSessionExpired(true);
    setSubmitError(new SessionExpiredError().message);
    focusFirstOf.current = ["reauth-password", "reauth-email"];
  }
  /**
   * The picture field: in one place only (with the publishing, after a refusal and before Publish…), so it's never
   * remounted mid-upload (its ids are fixed, and its state is its own). The Check it rows' buttons focus it there.
   */
  const pictureField = showPicture && (
    <div data-editor-picture="" className="rounded-control border border-surface-border p-4">
      <OrganiserLogoField
        organiser={pictureHere ?? {}}
        error={pictureError}
        onSaved={pictureSaved}
        onBusyChange={pictureBusyChange}
        onSessionExpired={pictureSessionExpired}
        sessionExpired={sessionExpired}
        unsavedWork
        savedMessage={initial ? "Profile picture saved. You can publish now." : "Profile picture saved. You can submit now."}
      />
    </div>
  );
  const checklistCard =
    checklist.length > 0 ? (
      <EditorCard title="Still to do">
        <PublishChecklist rows={checklist} onGo={(id) => (id === LOGO_PICKER_ID ? focusLogoPicker() : jumpTo(id))} />
      </EditorCard>
    ) : (
      // Not while the server's payouts refusal is on screen: it isn't ready then.
      !payoutsNeeded && <PublishReady>{reviewReason ? "Ready to send for review." : "Ready to publish."}</PublishReady>
    );
  // The organiser's publishing: the payouts refusal, a refusal's reason, and Publish… (or its question).
  const publishControls = (
    <>
      {payoutsError && <PayoutsPublishError id="publish-payouts-error" ref={payoutsErrorRef} message={payoutsError} />}

      {publishRefusal && (
        // Focused once shown (as the payouts refusal is), which reads it: no role="alert" too.
        <div
          ref={publishRefusalRef}
          id={PUBLISH_REFUSAL_ID}
          data-refusal={publishRefusal}
          tabIndex={-1}
          role="group"
          aria-labelledby={`${PUBLISH_REFUSAL_ID}-message`}
          className="flex flex-col items-start gap-2 border-l-2 border-danger py-1 pl-4 text-sm text-foreground"
        >
          <p id={`${PUBLISH_REFUSAL_ID}-message`}>{PUBLISH_REFUSALS[publishRefusal].text}</p>
          {PUBLISH_REFUSALS[publishRefusal].reload && (
            <Button variant="outline" size="sm" className="min-h-11" onClick={() => window.location.reload()}>
              Reload page
            </Button>
          )}
        </div>
      )}

      {/* After the refusal, not in it: it stays (with the saved picture) once the refusal has gone. */}
      {pictureField}

      {/* A saved draft's publishing (a new event sends itself from the bar: Submit for review). Not offered while it
          can't go through for want of payouts: the list above has the way to set them up. */}
      {initial && !payoutsBlocked && !publishConfirm && (
        <Button
          ref={publishOpenRef}
          variant="solid"
          // Sent for review with no question first when Sheltüh rejected or unpublished it last;
          // otherwise Publish… asks first (it goes live, and followers are emailed).
          onClick={removed ? handlePublish : openPublishConfirm}
          // Pressing it during a save is fine: it waits for that save's clip upload.
          busy={submitting}
          aria-describedby={submitDescription}
          className="min-h-11 w-fit"
        >
          {removed ? (submitting ? "Sending…" : "Send for review") : "Publish…"}
        </Button>
      )}

      {initial && !payoutsBlocked && publishConfirm && (
        <PublishConfirm
          reason={reviewReason}
          busy={submitting}
          describedBy={submitDescription}
          cancelRef={publishCancelRef}
          onConfirm={handlePublish}
          onCancel={closePublishConfirm}
        />
      )}
    </>
  );
  const adminPublishCard = (
    <AdminPublishCard
      isAdmin={isAdmin}
      initial={initial}
      createdId={createdId}
      reason={reason}
      setReason={setReason}
      publish={publish}
      setPublish={setPublish}
      errors={errors}
    />
  );

  /**
   * A live event's Save changes (PATCH /events/{id}/live): what can change while it's on sale, against the version on
   * screen (a stale one is the "someone changed this" note). Saved at once, with no new review.
   */
  async function handleLiveSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!current || saving) return;
    setSubmitError(null);
    showSessionExpired(false);
    setStatus(null);
    setConflict(false);
    // Only what can change live is checked (the rest can't be changed here, and isn't sent).
    const nextErrors: Record<string, string> = {};
    for (const key of ["description", "beforeYouGo", ...(external ? [] : ["ticketNote"])]) {
      if (problems[key]) nextErrors[key] = problems[key];
    }
    const sectionCheck = validateEventSections(sectionInputs(sections), { ticketingMode });
    showSectionErrors(sectionCheck.errors);
    const sectionProblem = Object.values(sectionCheck.errors)[0];
    if (sectionProblem) nextErrors.sections = sectionProblem;
    setErrors(nextErrors);
    setBeforeYouGoErrors(validateBeforeYouGo(beforeYouGo)?.rows ?? []);
    if (Object.keys(nextErrors).length > 0) {
      focusFirstInvalid(nextErrors);
      const count = Object.keys(nextErrors).length;
      setStatus(`Not saved: ${count === 1 ? "1 field needs" : `${count} fields need`} fixing. The first one is focused.`);
      return;
    }
    if (refuseOtherAccount()) return;
    const input: LiveEventUpdateInput = {
      expectedUpdatedAt: version ?? current.updatedAt,
      description: description.trim(),
      category,
      beforeYouGo: normaliseBeforeYouGo(beforeYouGo) ? beforeYouGo : null,
      ageRestriction,
      sections: sections.length > 0 ? sectionInputs(sections) : null,
    };
    if (!external) input.ticketNote = normaliseTicketNote(ticketNote);
    setSaving(true);
    try {
      const record = await updateLiveEvent(current.eventId, input, saveToken);
      setVersion(record.updatedAt);
      setSavedRecord(record);
      if (props.mode !== "admin") props.onSaved(record);
      setStatus("Saved. Your event page shows the changes now.");
    } catch (err) {
      handleError(err, "Couldn\u2019t save your changes.");
    } finally {
      setSaving(false);
    }
  }

  if (manage && initial) {
    /** The top bar's Publish… (or Resubmit for review): its panel, with the checklist and the question (Cancel focused). */
    function startPublish() {
      setPanel("publish");
      if (payoutsNeeded) void checkPayouts();
      if (payoutsBlocked) {
        // It can't go through yet: the panel is only what's still to do.
        setPublishRefusal(null);
      } else if (removed) {
        // Sent for review with no question (as on the steps): the panel's own button sends it.
        setPublishRefusal(null);
        focusPublish.current = "open";
      } else {
        openPublishConfirm();
      }
    }

    const moderationNote =
      (initial.status === "rejected" || initial.status === "draft") && initial.rejectionReason ? (
        <ModerationNote
          kind={initial.status === "rejected" ? "changes_needed" : "taken_off"}
          note={initial.rejectionReason}
          at={moderationNoteAt(initial)}
        />
      ) : null;

    const showMoreButton = (
      <button
        id={MANAGE_SHOW_MORE_ID}
        type="button"
        aria-expanded={showMore}
        aria-controls="event-essentials"
        onClick={() => setShowMore(!showMore)}
        className={`${BODY_S_STRONG} inline-flex min-h-12 items-center px-2 text-foreground underline-offset-4 hover:underline`}
      >
        {showMore ? "Show less" : "Show more"}
      </button>
    );

    return (
      <>
      <form ref={formRef} onSubmit={liveEdit ? handleLiveSave : handleSave} className="flex flex-col gap-6" noValidate>
        {/* The form's default button: Enter in a field saves, as it always has (Save changes is in More ⋯). */}
        <button ref={saveRef} type="submit" hidden tabIndex={-1}>
          Save changes
        </button>
        <ManageEventLayout
          topBar={
            <ManageTopBar
              stage={stage}
              actions={
                <>
                  {viewButton}
                  {moreMenu}
                  {/* busy, not disabled: the button keeps focus while it works (a disabled one drops it to the page).
                      It saves what's on screen, then sends it (the panel's checklist first). Live: Save changes, at once. */}
                  {liveEdit ? (
                    <button
                      id={LIVE_SAVE_ID}
                      type="submit"
                      aria-busy={saving || undefined}
                      className={manageButtonClass("signal")}
                    >
                      {saving ? "Saving…" : "Save changes"}
                    </button>
                  ) : (
                  <button
                    type="button"
                    aria-busy={submitting || undefined}
                    aria-haspopup="dialog"
                    aria-controls="panel-publish"
                    // Kept usable while payouts are needed (its panel has the way to set them up): this says why first.
                    aria-describedby={submitDescription}
                    onClick={() => {
                      if (!submitting) startPublish();
                    }}
                    className={manageButtonClass("signal")}
                  >
                    {removed ? "Resubmit for review" : "Submit for review"}
                  </button>
                  )}
                </>
              }
            />
          }
          notices={
            // Just published here: the outcome (focused) stays on the page, now the live event's editor.
            outcome || moderationNote || alerts ? (
              <>
                {outcome && <PublishOutcomeView outcome={outcome} editable={liveEdit} ref={outcomeRef} />}
                {moderationNote}
                {alerts}
              </>
            ) : undefined
          }
          tabs={<ManageTabs eventId={initial.eventId} tabs={manageTabs} />}
          editor={
            <>
              <TitleBlock
                title={
                  liveEdit ? (
                    // A live event's name can't change here (buyers have tickets for it).
                    <h2 className={MANAGE_TITLE_CLASS}>{title.trim() || "Untitled event"}</h2>
                  ) : (
                  <div className="flex flex-col gap-2">
                    <label htmlFor="title" className="sr-only">
                      Title
                    </label>
                    {/* A one-line field that wraps a long name at the frame's size (a textarea sized to its text):
                        Enter saves, as it would in an input, and a pasted line break becomes a space. */}
                    <textarea
                      id="title"
                      rows={1}
                      value={title}
                      placeholder="Untitled event"
                      autoComplete="off"
                      {...invalidProps("title")}
                      onChange={(e) => setTitle(e.target.value.replace(/[\r\n]+/g, " "))}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          formRef.current?.requestSubmit();
                        }
                      }}
                      className={`${MANAGE_TITLE_CLASS} -mx-2 field-sizing-content w-full min-w-0 resize-none rounded-control border-0 bg-transparent px-2 text-foreground placeholder:text-muted hover:bg-card`}
                    />
                    {fieldError("title")}
                  </div>
                  )
                }
                category={<CategoryChips value={category} onChange={setCategory} />}
              />
              {manageFieldRows(!liveEdit)}
              {addMoreRow(showMoreButton)}
              {/* The essentials (Before you go), opened by Show more; hidden, never unmounted, so its rows stay as typed. */}
              <div
                id="event-essentials"
                data-essentials=""
                hidden={!showMore}
                className="rounded-control border-control border-surface-border px-6 py-4"
              >
                {beforeYouGoField}
              </div>
              {/* The formatting bar shows while the description is being written (its shortcuts always work). */}
              <div className="group/description flex flex-col gap-2">
                <label htmlFor="description" className="sr-only">
                  Description
                </label>
                {/* Bold, italic and underline, stored as markers in the text (lib/formatted-text.ts). */}
                <div className="hidden group-focus-within/description:block">
                  <FormattingToolbar controls="description" formatting={descriptionFormatting} />
                </div>
                <textarea
                  ref={descriptionRef}
                  id="description"
                  rows={5}
                  value={description}
                  placeholder="Tell people what to expect — line-up, vibe, what to bring."
                  {...invalidProps("description")}
                  aria-describedby={errors.description ? `description-hint ${errorId("description")}` : "description-hint"}
                  onChange={(e) => setDescription(e.target.value)}
                  onKeyDown={descriptionFormatting.onKeyDown}
                  className="field-sizing-content min-h-36 w-full resize-none rounded-control border-control border-surface-border bg-background px-6 py-4 text-base leading-[1.3] tracking-[-0.0075em] text-foreground placeholder:text-disabled sm:text-lg"
                />
                <p id="description-hint" className="sr-only">
                  Shown in About this event. {formattingHint(descriptionFormatting.apple)}
                </p>
                {fieldError("description")}
              </div>
              {sectionRows()}
            </>
          }
          options={manageOptions(!liveEdit, liveEdit)}
          panels={
            liveEdit ? (
              <>
                {settingsPanel}
                {sectionPanels}
              </>
            ) : (
            <>
              {settingsPanel}
              {sectionPanels}
              <EditorPanel
                name="cover"
                open={panel === "cover"}
                onClose={closePanel("cover")}
                title={clipField ? "Photo and clip" : "Photo"}
              >
                {photoFields}
              </EditorPanel>
              <EditorPanel name="when" open={panel === "when"} onClose={closePanel("when")} title="Date and time">
                <div className="flex flex-col gap-5">{dateFields}</div>
              </EditorPanel>
              <EditorPanel
                name="venue"
                open={panel === "venue"}
                onClose={closePanel("venue")}
                title="Venue"
                subtitle="Publishing needs a confirmed pin."
              >
                <div
                  id={VENUE_LOCATION_ID}
                  tabIndex={-1}
                  role="group"
                  aria-labelledby="panel-venue-title"
                  aria-describedby={errors.location ? VENUE_LOCATION_ERROR_ID : undefined}
                  className="flex flex-col gap-5 outline-offset-4"
                >
                  {venueFields}
                </div>
              </EditorPanel>
              <EditorPanel
                name="tickets"
                open={panel === "tickets"}
                onClose={closePanel("tickets")}
                title="Tickets"
                subtitle={external ? undefined : "Buyers see the all-inclusive price."}
              >
                {externalTicketsCard}
                {seatingCard}
                {ticketTypesCard}
                {bookingFeeCard()}
                {ticketNoteCard}
              </EditorPanel>
              {!external && (
                <EditorPanel name="refunds" open={panel === "refunds"} onClose={closePanel("refunds")} title="Refunds">
                  {refundCard}
                </EditorPanel>
              )}
              <EditorPanel
                name="publish"
                open={panel === "publish"}
                onClose={closePanel("publish")}
                title={removed ? "Resubmit for review" : "Publish"}
                subtitle={stepIntro[3].intro}
                note={null}
              >
                {reauthInPublishPanel && reauthNotice}
                {/* The page's status line is behind this modal panel (inert): signing in again here is said here. */}
                <p role="status" className="text-sm text-foreground empty:sr-only">
                  {reauthInPublishPanel ? status : null}
                </p>
                {checklistCard}
                <div className="flex flex-col gap-4">{publishControls}</div>
              </EditorPanel>
            </>
            )
          }
        />
        {previewSheet}
      </form>
      {promoCodesPanel}
      {/* A live event's ticket panels hold forms of their own (release, lock, message), so they sit outside this one
          (a form can't hold a form). The line on the ticket is state, saved by this form's Save changes. */}
      {liveEdit &&
        liveManagePanels(
          !external && (
            <div className="flex flex-col gap-2 border-t border-surface-border pt-6">
              {ticketNoteCard}
              <p className="body-s text-muted">The line on the ticket is saved when you press Save changes.</p>
            </div>
          ),
        )}
      </>
    );
  }

  // ---- The New event steps (FINAL frames 807:11955 Step 1, 807:12112 Step 2, 807:12226 Step 3, 807:12351 the phone,
  // 807:12529 the admin's): one white panel on the muted page; the header, then the left column (the event's mini
  // card and the steps), the step's cards, and the Preview column; the sticky action bar under the panel.
  const stepsPlace = [venueName.trim(), venue.place ? venue.place.name : venue.suburb.trim()].filter(Boolean).join(", ");
  const stepsWhen = compactWhen(startIso, endIso, eventTimeZone);
  const stepsSuburb = venue.place ? venue.place.name : venue.suburb.trim();
  const stepsSaved = current ? `Saved ${formatTimeAgo(current.updatedAt)}` : "Not saved yet";
  const categoryLabel = EVENT_CATEGORIES.find((c) => c.value === category)?.label ?? category;
  const namedTickets = ticketTypes.filter((ticket) => ticket.name.trim());
  const lowestPrice = namedTickets.length > 0 ? Math.min(...namedTickets.map((ticket) => ticket.priceCents)) : null;
  const firstPaid = ticketTypes.find((ticket) => ticket.priceCents > 0 && ticket.name.trim());
  const sellsPaid = !isAdmin && sellsPaidTicketsOnSheltuh({ ticketingMode, ticketTypes });
  const detailsProblem = problems.title ?? problems.description;
  const venueProblem = problems.venueName ?? problems.suburb ?? (problems.venueAddress ? "Street address missing" : null);
  const checkRows: {
    key: string;
    state: "done" | "todo";
    name: string;
    value: string;
    mono?: boolean;
    action?: ReactNode;
  }[] = [
    {
      key: "details",
      state: detailsProblem ? "todo" : "done",
      name: "Photo and details",
      value: detailsProblem ?? [title.trim(), categoryLabel].filter(Boolean).join(" · "),
      action: detailsProblem ? <CheckAction label="Fix" row="Photo and details" onClick={() => jumpTo(problems.title ? "title" : "description")} /> : undefined,
    },
    {
      key: "when",
      state: problems.start || problems.end || dateProblem ? "todo" : "done",
      name: "Date and time",
      value: problems.start || problems.end ? "Add the start and end" : (dateProblem ?? stepsWhen),
      mono: !(problems.start || problems.end || dateProblem),
      action:
        problems.start || problems.end || dateProblem ? (
          <CheckAction
            label={problems.start || problems.end ? "Add date" : "Fix date"}
            row="Date and time"
            onClick={() => jumpTo(problems.start ? (start.date ? "start-time" : "start-date") : end.date ? "end-time" : "end-date")}
          />
        ) : undefined,
    },
    {
      key: "venue",
      state: venueProblem || !venueLocation.hasPin ? "todo" : "done",
      name: "Venue",
      value: venueProblem ?? (venueLocation.hasPin ? stepsPlace : LOCATION_REQUIRED_TEXT),
      action: venueProblem ? (
        <CheckAction
          label={problems.venueAddress && !problems.venueName && !problems.suburb ? "Add address" : "Add venue"}
          row="Venue"
          onClick={() => jumpTo(problems.venueName ? "venueName" : problems.venueAddress ? "venueAddress" : VENUE_SUBURB_ID)}
        />
      ) : !venueLocation.hasPin ? (
        <CheckAction label="Confirm pin" row="Venue" onClick={() => jumpTo(VENUE_LOCATION_ID)} />
      ) : undefined,
    },
    {
      key: "tickets",
      state: ticketProblem ? "todo" : "done",
      name: "Tickets",
      value: ticketProblem
        ? (problems[ticketProblem] ?? "Fix the ticket types")
        : external
          ? `Sold on ${initial?.externalProvider ?? "another site"}`
          : `${namedTickets.length} ticket ${namedTickets.length === 1 ? "type" : "types"}${lowestPrice !== null ? ` · from ${lowestPrice > 0 ? formatAud(lowestPrice) : "free"}` : ""}`,
      action: ticketProblem ? (
        <CheckAction label="Fix tickets" row="Tickets" onClick={() => jumpTo(controlForKey(ticketProblem) ?? "add-ticket-type")} />
      ) : undefined,
    },
    ...(!external && problems.refundDays
      ? [
          {
            key: "refunds",
            state: "todo" as const,
            name: "Refunds",
            value: problems.refundDays,
            action: <CheckAction label="Fix refunds" row="Refunds" onClick={() => jumpTo("refundDays")} />,
          },
        ]
      : []),
    // Said only when known: "Connected" once the organiser's payouts are on, or the fix while they're off.
    ...(sellsPaid && (payoutsNeeded || props.payoutsEnabled === true)
      ? [
          {
            key: "payouts",
            state: payoutsNeeded ? ("todo" as const) : ("done" as const),
            name: "Payouts",
            // The frame names the bank account ("CommBank •••• 2210"); the Stripe account while that isn't known.
            value: payoutsNeeded ? "Set up payouts before you submit" : (payoutBank ?? PAYOUT_ACCOUNT_FALLBACK),
            action: payoutsNeeded ? (
              <Link href={PAYOUTS_SETUP_HREF} className={CHECK_ACTION}>
                Set up payouts <span aria-hidden="true">→</span>
              </Link>
            ) : undefined,
          },
        ]
      : []),
    // An organiser without a profile picture (logo): the API refuses the submit until they add one, here (the field after
    // this card). Once added here, the row says so.
    ...(showPicture
      ? [
          logoNeeded
            ? {
                key: "picture",
                state: "todo" as const,
                name: "Profile picture",
                value: "Add a profile picture before you submit",
                action: <CheckAction label="Add picture" row="Profile picture" onClick={focusLogoPicker} />,
              }
            : { key: "picture", state: "done" as const, name: "Profile picture", value: "Added" },
        ]
      : []),
  ];
  // Known here to be checked before it goes live; the server can still send another one to review (its first paid event,
  // or a lot published in one day), which the other words allow for.
  const goesToReview = reviewReason !== null || eventReviewRequired === true || reservedSeating;
  const todoCount = checkRows.filter((row) => row.state === "todo").length;
  const submitBlocked = todoCount > 0 || reservedSeating;
  const barNote =
    step === 3 && !isAdmin && todoCount > 0
      ? `${todoCount} ${todoCount === 1 ? "thing" : "things"} to fix before you can submit`
      : step === 3 && !isAdmin && reservedSeating
        ? "Set up the seats before you can submit"
        : stepsSaved;

  /** Step 3's Submit for review: saves what's on screen (creating the draft if needed), then sends it in. */
  function submitForReview() {
    if (todoCount > 0) {
      const first = checkRows.find((row) => row.state === "todo");
      if (first?.key === "details") jumpTo(problems.title ? "title" : "description");
      else if (first?.key === "when") jumpTo(problems.start ? "start-date" : "end-date");
      else if (first?.key === "venue")
        jumpTo(
          venueProblem ? (problems.venueName ? "venueName" : problems.venueAddress ? "venueAddress" : VENUE_SUBURB_ID) : VENUE_LOCATION_ID,
        );
      else if (first?.key === "tickets") jumpTo(controlForKey(ticketProblem ?? "") ?? "add-ticket-type");
      else if (first?.key === "refunds") jumpTo("refundDays");
      // Added here: the picture field, marked invalid with its error (as the join flow's Continue), its picker focused.
      // While one is uploading: "still uploading", by the buttons, focused (it goes once the upload is over).
      else if (first?.key === "picture") {
        if (pictureBusy) {
          setPublishRefusal("picture_uploading");
          focusPublish.current = "refusal";
          showSection(3, "publish");
        } else {
          setPictureError(PICTURE_SUBMIT_ERROR);
          focusPicture.current = true;
        }
      }
      return;
    }
    if (reservedSeating || saving || submitting) return;
    publishAfterSave.current = true;
    setSubmitting(true);
    formRef.current?.requestSubmit(saveRef.current ?? undefined);
  }

  const ticketTypesStepCard = (
    <TicketTypesStepCard
      ticketingMode={ticketingMode}
      ticketTypes={ticketTypes}
      setTicketTypes={setTicketTypes}
      newTicketFeePolicy={newTicketFeePolicy}
      errors={errors}
      groupsEnabled={groupsEnabled}
      reservedSeating={reservedSeating}
      addGroupTicket={addGroupTicket}
      payoutsNeeded={payoutsNeeded}
      isAdmin={isAdmin}
      savedRecord={savedRecord}
      initial={initial}
      feesDiffer={feesDiffer}
      updateTicket={updateTicket}
      removeTicket={removeTicket}
      openTickets={openTickets}
      setOpenTickets={setOpenTickets}
    />
  );
  const ticketNoteStepShown = showTicketNote || Boolean(errors.ticketNote);
  const seatingRefundsCard = ticketingMode === "sheltuh" && (
    <EditorCard title="Seating and refunds">
      <SeatingChoiceField
        value={seatingChoice}
        onChange={setSeatingChoice}
        event={initial}
        admin={isAdmin}
        locked={!isAdmin && initial?.ticketingLocked === true}
        legendClassName={FORM_LABEL}
      />
      <RefundPolicyField
        policy={refundPolicy}
        onPolicyChange={(policy) => {
          setRefundPolicy(policy);
          clearRefundErrors();
        }}
        days={refundDays}
        onDaysChange={(days) => {
          setRefundDays(days);
          clearRefundErrors();
        }}
        policyError={errors.refundPolicy}
        daysError={errors.refundDays}
        savedTerms={savedRecord ?? initial}
        startsAt={startInstant(start, timeZone)}
        timeZone={timeZone}
        admin={isAdmin}
        checkedRef={refundChoiceRef}
        daysRef={refundDaysRef}
        legendClassName={FORM_LABEL}
      />
      {!ticketNoteStepShown && (
        <button
          type="button"
          onClick={() => {
            setShowTicketNote(true);
            requestAnimationFrame(() => document.getElementById("ticketNote")?.focus());
          }}
          className={TEXT_LINK}
        >
          + {TICKET_NOTE_LABEL} (optional)
        </button>
      )}
    </EditorCard>
  );
  const checkItCard = (
    <EditorCard title="Check it">
      <ul className="flex flex-col gap-4">
        {checkRows.map((row) => (
          <CheckRow key={row.key} check={row.key} state={row.state} name={row.name} value={row.value} mono={row.mono} action={row.action} />
        ))}
      </ul>
    </EditorCard>
  );
  const stepsTitle =
    !isAdmin && step === 3 ? title.trim() || "Untitled event" : isAdmin && initial ? title.trim() || "Untitled event" : "New event";

  return (
    <form ref={formRef} onSubmit={handleSave} className={isAdmin ? "flex flex-col gap-6" : "flex flex-col bg-surface"} noValidate>
      {/* An organiser's New event is full screen (lib/organiser-nav.ts): the panel on the muted page, 64 from its
          sides (16 on a phone), as drawn. The admin's page draws its own frame and heading. */}
      <div className={isAdmin ? "contents" : "px-4 pt-4 pb-4 lg:px-16 lg:pt-8 lg:pb-8"}>
        <div
          data-steps-panel=""
          className={
            isAdmin
              ? "flex flex-col gap-6"
              : // As drawn: 48 by 40 inside from 1280 (32 down to the columns), 16 by 24 on a phone (24 between its parts).
                "mx-auto flex w-full max-w-[90rem] flex-col gap-6 rounded-card bg-background px-4 py-6 sm:px-12 sm:py-10 xl:gap-8"
          }
        >
          {/* The top: the header, and below 1280px "Preview event page" right under it (frame 807:12351's "Top"). */}
          <div className="flex flex-col">
            {!isAdmin && <StepsHeader backHref={EVENTS_HREF} title={stepsTitle} saved={stepsSaved} />}
            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              className="inline-flex h-12 w-full items-center justify-center rounded-control border-control border-foreground bg-background px-6 text-base leading-[1.3] font-medium tracking-[-0.0075em] text-foreground hover:bg-foreground hover:text-background xl:hidden"
            >
              Preview event page
            </button>
          </div>
          <div className="flex flex-col gap-6 xl:flex-row xl:items-start xl:gap-10">
            <div className="flex flex-col gap-6 xl:w-58 xl:shrink-0 xl:[@media(min-height:48rem)]:sticky xl:[@media(min-height:48rem)]:top-6">
              <div className="hidden xl:block">
                <EventMiniCard
                  poster={poster}
                  imageUrl={photoUrl ?? undefined}
                  imageFocus={photoUrl ? imageFocus : null}
                  title={title.trim() || "Untitled event"}
                  line={[stepsWhen.split(" · ")[0], stepsSuburb].filter(Boolean).join(" · ")}
                />
              </div>
              <StepNav current={step} onSelect={goToStep} complete={complete} errorCounts={errorCounts} admin={isAdmin} />
            </div>

            <div className="flex min-w-0 flex-1 flex-col gap-6">
              {/* Notices: on every step, at the top, so they're seen wherever the person has scrolled. */}
              {stepsRejectionNote}
              {alerts}

              <StepPanel n={1} step={step} title={stepIntro[1].title} intro={stepIntro[1].intro} titleRef={stepTitleRef}>
                {adminOrganiserCard}

                <EditorCard title="Photo">{photoFields}</EditorCard>

                <EditorCard title="Basics">
                  {titleField}
                  <CategoryChips value={category} onChange={setCategory} legendVisible look="form" />
                  {descriptionField}
                  {/* Not drawn in the frames: kept (it saves today) behind its own button; open when the event has rows, or an error. */}
                  {showMore || errors.beforeYouGo || firstBeforeYouGoError(beforeYouGoErrors) ? (
                    beforeYouGoField
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowMore(true)}
                      className={TEXT_LINK}
                    >
                      + Before you go (optional)
                    </button>
                  )}
                </EditorCard>

                <EditorCard
                  title="Venue"
                  titleId="venue-heading"
                  helper="Publishing needs a confirmed pin."
                  id={VENUE_LOCATION_ID}
                  tabIndex={-1}
                  role="group"
                  aria-labelledby="venue-heading"
                  aria-describedby={errors.location ? VENUE_LOCATION_ERROR_ID : undefined}
                  className="outline-offset-4"
                >
                  {venueFields}
                </EditorCard>

                <EditorCard
                  title="Date and time"
                  helper={`Local time (${zoneShortLabel(timeZone, venue.place?.state ?? initial?.state).replace(/ time$/, "")}).`}
                >
                  {dateFields}
                </EditorCard>
              </StepPanel>

              <StepPanel n={2} step={step} title={stepIntro[2].title} intro={stepIntro[2].intro} titleRef={stepTitleRef}>
                {adminTicketingCard}
                {externalTicketsCard}
                {ticketTypesStepCard}
                {bookingFeeCard(
                  firstPaid && (
                    <p className={FORM_HINT}>
                      Buyers see one all-inclusive price: {buyerPrice(firstPaid.priceCents, firstPaid.feePolicy)} for {firstPaid.name.trim()}.
                    </p>
                  ),
                )}
                {seatingRefundsCard}
                {ticketNoteStepShown && ticketNoteCard}
              </StepPanel>

              <StepPanel n={3} step={step} title={stepIntro[3].title} intro={stepIntro[3].intro} titleRef={stepTitleRef}>
                {checkItCard}
                {/* A draft already saved (the admin's steps never; an organiser's only in an editor opened on one): its own
                  publishing, the question first. A new one sends itself from the bar (Submit for review): only a
                  refusal, and the picture field, here then. */}
              {!isAdmin && (initial || publishRefusal || payoutsError || showPicture) && (
                <div className="flex flex-col gap-4">{publishControls}</div>
              )}
                {!isAdmin && (
                  <WhatHappensNext
                    lines={
                      goesToReview
                        ? [
                            "1. You submit — the event shows “In review” in Your events.",
                            "2. The Sheltüh team checks it, usually within 1 business day.",
                            "3. Approved: it goes live and your followers hear about it. Changes needed: we tell you exactly what to fix.",
                          ]
                        : [
                            sellsPaid
                              ? "Most events go live straight away. Your first paid event is always checked, usually within 1 business day."
                              : "Most events go live straight away. If we need to check yours, it usually takes 1 business day.",
                          ]
                    }
                  />
                )}
                {adminPublishCard}
              </StepPanel>
            </div>

            <aside
              aria-label="Event page preview"
              className="hidden xl:flex xl:w-80 xl:shrink-0 xl:flex-col xl:gap-4 xl:[@media(min-height:48rem)]:sticky xl:[@media(min-height:48rem)]:top-6"
            >
              <PreviewColumnHead shown={previewShown} onToggle={() => setPreviewShown((shown) => !shown)} controls="steps-phone-preview" />
              <div id="steps-phone-preview" hidden={!previewShown} className="relative">
                <div aria-hidden="true">
                  <PhonePreviewCard event={previewEvent} tickets={namedTickets} when={stepsWhen} place={stepsPlace} />
                </div>
                {/* The frame's card, as drawn; pressed, the real event page in the Preview sheet (the button that
                    opens it below 1280px gives way to this column). */}
                <button
                  type="button"
                  onClick={() => setPreviewOpen(true)}
                  className="absolute inset-0 cursor-pointer rounded-[24px] focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-foreground"
                >
                  <span className="sr-only">Preview event page</span>
                </button>
              </div>
            </aside>
          </div>
        </div>
      </div>

      <EditorBar
        step={step}
        onStep={goToStep}
        saveRef={saveRef}
        saving={saving}
        saveLabel={saveLabel(isAdmin, Boolean(initial), Boolean(createdId), reservedSeating)}
        // As drawn: Save draft on step 1 only (steps 2 and 3 have Back and their primary; Submit for review saves). Not
        // drawn: a new event with reserved seating is saved to go on to its seat map, so its save stays on every step;
        // and the admin's steps save from any step.
        showSave={step === 1 || isAdmin || Boolean(initial) || reservedSeating}
        note={barNote}
        submit={
          // A saved draft publishes from its Publish card (step 3), with the question first.
          isAdmin || initial
            ? undefined
            : {
                label: removed ? "Resubmit for review" : "Submit for review",
                onClick: submitForReview,
                blocked: submitBlocked,
                busy: submitting,
                
              }
        }
      />
      {previewSheet}
    </form>
  );
}
