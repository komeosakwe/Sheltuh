import { generatedSampleEvents } from "./sample-events-more";
import { withSamplePhoto } from "./sample-photos";
import { sampleEventWeeksLater, sampleScheduleWeeks } from "./sample-schedule";
import type { SheltuhEvent } from "./types";

/**
 * Fictional demo events. `startsAt` / `endsAt` are real UTC instants (the
 * same shape the live API returns) computed from each event's intended
 * Australia/Melbourne wall-clock time, accounting for AEST/AEDT — see
 * lib/format.ts for how they're rendered back to Melbourne local time. The
 * dates below are the schedule as written; `sampleEvents` moves it on by
 * whole weeks so it's always upcoming (lib/sample-schedule.ts).
 */
const coreSampleEvents: SheltuhEvent[] = [
  {
    id: "evt-neon-static",
    slug: "neon-static",
    title: "Neon Static",
    description:
      "A night of fuzzed-out guitars and analog synths from three of Melbourne's loudest emerging acts. Warehouse 9 turns its loading dock into a makeshift stage for one night only, with local artists projecting live visuals behind the bands.",
    category: "live-music",
    suburb: "Collingwood",
    venueName: "Warehouse 9",
    venueAddress: "9 Rupert Street, Collingwood VIC 3066",
    coordinates: { lat: -37.8025, lng: 144.988 },
    startsAt: "2026-09-25T10:00:00.000Z",
    endsAt: "2026-09-25T14:00:00.000Z",
    // 10:30 pm in Melbourne (AEST), matching its "Entry" row below.
    lastEntryAt: "2026-09-25T12:30:00.000Z",
    organiserName: "Static Collective",
    audience: "Fans of loud, DIY live music. Mixed-age crowd, skews 20s–30s.",
    whatToExpect: "Standing room only, no seating. Sound levels are loud — earplugs available for free at the door.",
    ageRestriction: "18+. Bar on site, photo ID required.",
    beforeYouGo: [
      { label: "Entry", value: "7:30 pm – 10:30 pm" },
      { label: "Age", value: "18+ · Photo ID required" },
      { label: "Extras", value: "Free earplugs at the bar" },
    ],
    accessibility: "Step-free entry via the loading dock ramp. No accessible toilet on site.",
    poster: { pattern: "burst", background: "#000000", primary: "#ff4800", secondary: "#fffae7" },
    ticketTypes: [
      {
        id: "neon-static-ga",
        name: "General admission",
        priceCents: 3000,
        feePolicy: "buyer-pays",
        quantityAvailable: 150,
      },
      {
        id: "neon-static-vip",
        name: "VIP (side-of-stage viewing)",
        description: "Includes one drink token and a signed poster.",
        priceCents: 5500,
        feePolicy: "organiser-absorbs",
        quantityAvailable: 20,
      },
    ],
  },
  {
    id: "evt-paper-moon-ceramics",
    slug: "paper-moon-ceramics-lab",
    title: "Paper Moon Ceramics Lab",
    description:
      "A relaxed, beginner-friendly hand-building workshop. Walk out with two greenware pieces (glazing and firing included, ready for pickup two weeks later). All materials, aprons and tea provided.",
    category: "workshop",
    suburb: "Northcote",
    venueName: "The Kiln Room",
    venueAddress: "212 High Street, Northcote VIC 3070",
    coordinates: { lat: -37.7715, lng: 144.9995 },
    startsAt: "2026-10-03T00:00:00.000Z",
    endsAt: "2026-10-03T03:00:00.000Z",
    organiserName: "Paper Moon Studio",
    audience: "Complete beginners welcome — no experience needed.",
    whatToExpect: "Seated at a shared table, hands-on the whole time. Wear clothes you don't mind getting clay on.",
    ageRestriction: "All ages. Under-16s to be accompanied by an adult.",
    accessibility: "Ground floor, step-free entry and an accessible toilet on site.",
    poster: { pattern: "rings", background: "#ff4800", primary: "#000000", secondary: "#fffae7" },
    ticketTypes: [
      {
        id: "paper-moon-seat",
        name: "Workshop seat",
        description: "Includes all clay, glazing and firing.",
        priceCents: 6500,
        feePolicy: "organiser-absorbs",
        quantityAvailable: 12,
      },
      {
        // A group ticket (docs/architecture.md, "Group tickets"): 8 groups of 4, so 32 people (capacity counts people).
        id: "paper-moon-group",
        name: "Group of 4",
        description: "Four seats at the table, booked together.",
        priceCents: 24000,
        feePolicy: "organiser-absorbs",
        quantityAvailable: 32,
        admits: 4,
      },
    ],
  },
  {
    id: "evt-southbank-sketch-salon",
    slug: "southbank-sketch-salon",
    title: "Southbank Sketch Salon",
    description:
      "A drop-in life drawing salon for all skill levels. Bring your own materials or borrow a set at the door. Professional models, moody lighting and quiet company — no instruction, just time to draw.",
    category: "art",
    suburb: "Southbank",
    venueName: "The Boyd Annex",
    venueAddress: "207 City Road, Southbank VIC 3006",
    coordinates: { lat: -37.8267, lng: 144.9614 },
    startsAt: "2026-09-30T08:30:00.000Z",
    endsAt: "2026-09-30T11:00:00.000Z",
    organiserName: "Southbank Drawing Group",
    audience: "Solo attendees are the norm here, not the exception — quiet, focused room.",
    whatToExpect: "Untutored drawing session with a posed model. Bring your own paper/materials, or borrow a basic set at the door.",
    ageRestriction: "18+ (the model poses nude for part of the session).",
    accessibility: "Lift access to the studio. Please contact the organiser ahead if you need an accessible easel height.",
    poster: { pattern: "grid", background: "#fffae7", primary: "#000000", secondary: "#ff4800" },
    ticketTypes: [
      {
        id: "sketch-salon-entry",
        name: "Entry (donation welcome at the door)",
        priceCents: 0,
        feePolicy: "buyer-pays",
        quantityAvailable: 40,
      },
    ],
  },
  {
    id: "evt-laneway-projections",
    slug: "laneway-projections-after-dark",
    title: "Laneway Projections: After Dark",
    description:
      "A free outdoor projection trail through a CBD laneway, featuring six looped works from Melbourne digital artists. Wander through any time across the evening — no ticket scanning, just show up.",
    category: "pop-up",
    suburb: "Melbourne CBD",
    venueName: "Hosier Lane Annex",
    venueAddress: "Hosier Lane, Melbourne VIC 3000",
    coordinates: { lat: -37.8171, lng: 144.9705 },
    startsAt: "2026-10-08T08:00:00.000Z",
    endsAt: "2026-10-08T12:00:00.000Z",
    organiserName: "Afterimage Projects",
    audience: "Anyone — open-air, drop-in, easy for solo visitors or families.",
    whatToExpect: "Outdoors in a public laneway. Walk through at your own pace, no set start time or seating.",
    ageRestriction: "All ages.",
    accessibility: "Laneway is paved but narrow and uneven in places — wheelchair passable with care.",
    poster: { pattern: "stripes", background: "#000000", primary: "#fffae7", secondary: "#ff4800" },
    ticketTypes: [
      {
        id: "laneway-projections-entry",
        name: "Free entry",
        priceCents: 0,
        feePolicy: "buyer-pays",
        quantityAvailable: 500,
      },
    ],
  },
  {
    id: "evt-fitzroy-poetry-noise",
    slug: "fitzroy-poetry-and-noise",
    title: "Fitzroy Poetry & Noise",
    description:
      "Spoken word sets traded off with short noise and ambient performances in a tin-walled backroom bar. Open mic slots available on the night — put your name down at the door.",
    category: "live-music",
    suburb: "Fitzroy",
    venueName: "The Tin Shed",
    venueAddress: "88 Brunswick Street, Fitzroy VIC 3065",
    coordinates: { lat: -37.7986, lng: 144.9784 },
    startsAt: "2026-10-16T08:30:00.000Z",
    endsAt: "2026-10-16T11:30:00.000Z",
    organiserName: "Loose Tongue Collective",
    audience: "First-timers welcome on the open mic list — this crowd is encouraging, not competitive.",
    whatToExpect: "Small backroom bar, standing and limited seating. Noise sets can be loud in bursts.",
    ageRestriction: "18+. Licensed venue.",
    accessibility: "Two steps at the entrance, no ramp — contact the venue ahead if this is a barrier.",
    poster: { pattern: "waves", background: "#ff4800", primary: "#fffae7", secondary: "#000000" },
    ticketTypes: [
      {
        id: "fitzroy-poetry-entry",
        name: "Entry",
        priceCents: 2000,
        feePolicy: "buyer-pays",
        quantityAvailable: 60,
      },
    ],
  },
  {
    id: "evt-brunswick-zine-fair",
    slug: "brunswick-zine-fair",
    title: "Brunswick Zine Fair",
    description:
      "Sixty-odd tables of self-published zines, risograph prints, comics and small-press books from across Victoria. Free entry, all ages, cash and card both welcome at stalls.",
    category: "pop-up",
    suburb: "Brunswick",
    venueName: "Brunswick Mechanics Hall",
    venueAddress: "270 Sydney Road, Brunswick VIC 3056",
    coordinates: { lat: -37.766, lng: 144.9598 },
    startsAt: "2026-09-27T01:00:00.000Z",
    endsAt: "2026-09-27T06:00:00.000Z",
    organiserName: "Small Press Melbourne",
    audience: "Zine-makers, readers and the curious — browsing solo is completely normal.",
    whatToExpect: "A busy hall of stalls. Casual, no schedule to follow — come and go as you like.",
    ageRestriction: "All ages.",
    accessibility: "Step-free entry and wide aisles between stalls. Accessible toilet on site.",
    poster: { pattern: "confetti", background: "#fffae7", primary: "#ff4800", secondary: "#000000" },
    ticketTypes: [
      {
        id: "zine-fair-entry",
        name: "Free entry",
        priceCents: 0,
        feePolicy: "buyer-pays",
        quantityAvailable: 1000,
      },
    ],
  },
  {
    id: "evt-off-kilter",
    slug: "off-kilter-a-new-play",
    title: "Off-Kilter: A New Play",
    description:
      "A new 75-minute two-hander about two former housemates renegotiating a friendship, staged in the round in an intimate studio space. Written and directed by emerging Melbourne playwright R. Okafor-Lane.",
    category: "theatre",
    suburb: "St Kilda",
    venueName: "The Esplanade Studio",
    venueAddress: "14 Fitzroy Street, St Kilda VIC 3182",
    coordinates: { lat: -37.8615, lng: 144.9793 },
    startsAt: "2026-11-14T08:00:00.000Z",
    endsAt: "2026-11-14T09:30:00.000Z",
    organiserName: "Off-Kilter Theatre Co.",
    audience: "General theatre audience — contains coarse language.",
    whatToExpect: "Fixed seating in the round, 75 minutes with no interval.",
    ageRestriction: "Recommended 15+ for coarse language and mature themes.",
    accessibility: "Lift access to the studio; one wheelchair space with a companion seat beside it, both on the seat map.",
    poster: { pattern: "curtain", background: "#000000", primary: "#ff4800", secondary: "#000000" },
    // Reserved seating (lib/sample-seat-maps.ts): staged in the round, 60
    // numbered seats with a few already taken. Both tiers are seated, so the
    // event page shows the seated panel and the seat page works in the demo.
    // `remaining` is what the API would send for the demo map (10 or fewer
    // left): 10 concession seats are still free (tests/seating/sample-map.test.ts).
    seating: { version: 1 },
    ticketTypes: [
      {
        id: "off-kilter-full",
        name: "Full price",
        priceCents: 3500,
        feePolicy: "buyer-pays",
        quantityAvailable: 45,
        seated: true,
      },
      {
        id: "off-kilter-concession",
        name: "Concession",
        description: "Student, health care card and pensioner concession.",
        priceCents: 2500,
        feePolicy: "buyer-pays",
        quantityAvailable: 15,
        remaining: 10,
        seated: true,
      },
    ],
  },
  {
    id: "evt-analog-print-weekend",
    slug: "analog-print-weekend",
    title: "Analog Print Weekend",
    description:
      "A two-day screen printing intensive covering exposure, registration and multi-colour printing. Leave with a finished run of prints on paper and tote bags. Small class size, all skill levels welcome.",
    category: "workshop",
    suburb: "Abbotsford",
    venueName: "Convent Print Studio",
    venueAddress: "1 St Heliers Street, Abbotsford VIC 3067",
    coordinates: { lat: -37.8046, lng: 145.0154 },
    startsAt: "2026-11-20T23:00:00.000Z",
    endsAt: "2026-11-22T05:00:00.000Z",
    organiserName: "Convent Print Studio",
    audience: "Beginners and hobbyists — no prior screen printing experience assumed.",
    whatToExpect: "Two full days, mostly on your feet at the print tables. Small group, hands-on the whole time.",
    ageRestriction: "16+.",
    accessibility: "Ground-floor studio, step-free entry, accessible toilet on site.",
    poster: { pattern: "halftone", background: "#ff4800", primary: "#000000", secondary: "#000000" },
    ticketTypes: [
      {
        id: "print-weekend-seat",
        name: "Two-day pass",
        description: "Includes all materials and two finished tote bags.",
        priceCents: 12000,
        feePolicy: "organiser-absorbs",
        quantityAvailable: 10,
        // A few left, as the API says it (only at 10 or fewer): "Only 4 left."
        remaining: 4,
      },
    ],
  },
  // External ticketing (docs/architecture.md, "External ticketing"): listed
  // here, tickets sold on another site. No ticket types. The links are
  // placeholders: the demo never sends anyone to buy anything.
  {
    id: "evt-thornbury-dub-session",
    slug: "thornbury-dub-session",
    title: "Thornbury Dub Session",
    description:
      "A long night of dub and roots on a hand-built sound system, with three selectors and a live horn section. Tickets are sold on Humanitix by the organisers.",
    category: "live-music",
    suburb: "Thornbury",
    venueName: "The Bluestone Hall",
    venueAddress: "800 High Street, Thornbury VIC 3071",
    coordinates: { lat: -37.7553, lng: 145.0007 },
    startsAt: "2026-11-07T08:30:00.000Z",
    endsAt: "2026-11-07T13:00:00.000Z",
    organiserName: "Low End Theory Sound",
    poster: { pattern: "waves", background: "#ff4800", primary: "#fffae7", secondary: "#000000" },
    ticketTypes: [],
    ticketingMode: "external",
    externalTicketUrl: "https://events.humanitix.com/thornbury-dub-session-demo",
    externalFree: false,
    externalPriceFromCents: 3500,
    externalProvider: "Humanitix",
  },
  {
    id: "evt-footscray-open-studios",
    slug: "footscray-open-studios",
    title: "Footscray Open Studios",
    description:
      "Twelve artists open their studios for an afternoon of works in progress, demos and conversation. Free entry; RSVP on the organisers' own site so they know how many to expect.",
    category: "art",
    suburb: "Footscray",
    venueName: "Nicholson Street Studios",
    venueAddress: "12 Nicholson Street, Footscray VIC 3011",
    coordinates: { lat: -37.8, lng: 144.8998 },
    startsAt: "2026-11-27T23:00:00.000Z",
    endsAt: "2026-11-28T05:00:00.000Z",
    organiserName: "Footscray Studio Collective",
    poster: { pattern: "grid", background: "#fffae7", primary: "#000000", secondary: "#ff4800" },
    ticketTypes: [],
    ticketingMode: "external",
    externalTicketUrl: "https://www.example.com/footscray-open-studios/rsvp",
    externalFree: true,
    externalProvider: null,
  },
];

/**
 * Whole weeks the written dates move on, so the schedule starts in the current
 * week (lib/sample-schedule.ts). SAMPLE_EVENTS_AS_WRITTEN keeps the dates as
 * written: the unit tests set it (vitest.config.mts), as they pin their clocks
 * to these dates. Only the server can read it; the browser always moves them.
 */
const weeksLater = process.env.SAMPLE_EVENTS_AS_WRITTEN ? 0 : sampleScheduleWeeks(Date.now());

/** The hand-written showcase events followed by the compact, generated ones. */
export const sampleEvents: SheltuhEvent[] = [...coreSampleEvents, ...generatedSampleEvents].map((event) =>
  withSamplePhoto(sampleEventWeeksLater(event, weeksLater)),
);
