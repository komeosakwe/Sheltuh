import { type GetToken } from "@/lib/api/client";
import { VenuePinStep, VenuePlaceLink } from "@/components/dashboard/VenueLocationField";
import type { PickedPlace } from "@/components/dashboard/VenuePlaceSearch";
import VenueSuburbField, { VenueZoneField } from "@/components/dashboard/VenueSuburbField";
import { placeName } from "@/lib/place";
import { FORM_INPUT, FORM_LABEL } from "@/components/dashboard/editor/form-styles";
import { startInstant, suburbCentre } from "@/components/dashboard/editor/editor-helpers";
import { errorId, VENUE_NAME_HINT, VENUE_NAME_HINT_ID } from "@/components/dashboard/editor/editor-ids";
import type { VenueLocationState } from "@/components/dashboard/VenueLocationField";
import type { VenuePlaceState } from "@/components/dashboard/VenueSuburbField";
import { fieldError as fieldErrorOf, invalidProps as invalidPropsOf } from "@/components/dashboard/editor/field-errors";

/**
 * The venue: the Google place search (which fills the fields it can), the venue's name, suburb and street address,
 * the zone choice where a suburb has one, and the pin step. The values are the editor's; this draws them.
 */
export function VenueFields({
  venueLocation,
  saveToken,
  handlePicked,
  venueName,
  setVenueName,
  venueAddress,
  setVenueAddress,
  venue,
  errors,
  clearErrors,
  venueNameHint,
  setVenueNameHint,
  start,
  timeZone,
  zoneChoice,
}: {
  venueLocation: VenueLocationState;
  saveToken: GetToken;
  handlePicked: (picked: PickedPlace) => void;
  venueName: string;
  setVenueName: (name: string) => void;
  venueAddress: string;
  setVenueAddress: (address: string) => void;
  venue: VenuePlaceState;
  errors: Record<string, string>;
  clearErrors: (...keys: string[]) => void;
  venueNameHint: boolean;
  setVenueNameHint: (shown: boolean) => void;
  start: { date: string; time: string };
  timeZone: string;
  zoneChoice: boolean;
}) {
  const invalidProps = (key: string) => invalidPropsOf(errors, key);
  const fieldError = (name: string) => fieldErrorOf(errors, name);
  return (
    <>
      <VenuePlaceLink
        location={venueLocation}
        getToken={saveToken}
        onPicked={handlePicked}
        venueName={venueName}
        venueAddress={venueAddress}
        suburb={venue.place ? placeName(venue.place.name, venue.place.state) : venue.suburb}
        error={errors.location}
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2 sm:col-span-1">
          <label htmlFor="venueName" className={FORM_LABEL}>
            Venue name
          </label>
          <input
            id="venueName"
            value={venueName}
            {...invalidProps("venueName")}
            aria-describedby={
              [errors.venueName ? errorId("venueName") : "", venueNameHint ? VENUE_NAME_HINT_ID : ""].filter(Boolean).join(" ") || undefined
            }
            onChange={(e) => {
              setVenueName(e.target.value);
              setVenueNameHint(false);
            }}
            className={FORM_INPUT}
          />
          {fieldError("venueName")}
          {/* Said as it appears (a pick is made elsewhere in the card), and read with the field after. */}
          <p id={VENUE_NAME_HINT_ID} aria-live="polite" className="text-xs text-muted empty:sr-only">
            {venueNameHint ? VENUE_NAME_HINT : ""}
          </p>
        </div>
        <div className="sm:col-span-1">
          <VenueSuburbField
            venue={venue}
            suburbError={errors.suburb ?? errors.state}
            timeZoneError={errors.timeZone}
            startsAt={startInstant(start, timeZone)}
            // The place (and with it the zone) comes from the suburb: all three errors go with it.
            onSuburbEdit={() => clearErrors("suburb", "state", "timeZone")}
          />
        </div>
        <div className="flex flex-col gap-2 sm:col-span-2">
          <label htmlFor="venueAddress" className={FORM_LABEL}>
            Address
          </label>
          <input
            id="venueAddress"
            value={venueAddress}
            {...invalidProps("venueAddress")}
            onChange={(e) => setVenueAddress(e.target.value)}
            className={FORM_INPUT}
          />
          {fieldError("venueAddress")}
        </div>
        {zoneChoice && (
          // A row of its own, so the zones' names have room.
          <div className="sm:col-span-2">
            <VenueZoneField venue={venue} timeZoneError={errors.timeZone} onZoneEdit={() => clearErrors("timeZone")} />
          </div>
        )}
      </div>
      {venueLocation.mode !== "search" && (
        // A stacking context of its own: Leaflet's panes (z-index up to 700) can't paint over the sticky bar.
        <div className="isolate">
          <VenuePinStep
            location={venueLocation}
            suburbCentre={suburbCentre(venue)}
            waiting={Boolean(venue.suburb.trim()) && venue.loading}
            suburbTyped={Boolean(venue.suburb.trim())}
            suburbLabel={venue.place ? placeName(venue.place.name, venue.place.state) : ""}
            onEdit={() => clearErrors("location")}
          />
        </div>
      )}
    </>
  );
}
