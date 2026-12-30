import type { SalesActivity, SalesCard, SalesLogEntry, SalesLogKind, SalesPerson } from "@/lib/sales";

/** Made-up people for the sales tracker's tests. */
export const salesPerson = (extra: Partial<SalesPerson> = {}): SalesPerson => ({
  id: "p1",
  name: "Sam Lee",
  org: "Night Market",
  email: "sam@night.test",
  link: "",
  track: "host",
  stage: "todo",
  nextStep: "",
  nextDate: null,
  emailSource: "",
  emailLabel: "",
  notes: "",
  doNotContact: false,
  createdAt: "2027-01-01T01:00:00.000Z",
  step: "",
  closeReason: "",
  closeNote: "",
  askAgainOn: null,
  phone: "",
  ownerId: null,
  source: "",
  eventType: "",
  eventMonth: "",
  expectedTickets: null,
  ticketPriceCents: null,
  valueCents: null,
  deadline: null,
  organiserId: null,
  eventOn: null,
  eventName: "",
  eventLink: "",
  ...extra,
});

/** `activity` fills in only what it's given: nobody's contacted to start with. */
export const salesCard = ({ activity, ...extra }: Partial<Omit<SalesCard, "activity">> & { activity?: Partial<SalesActivity> } = {}): SalesCard => ({
  ...salesPerson(extra),
  emails: extra.emails ?? [],
  account: extra.account ?? null,
  activity: { tries: 0, emails: 0, contactedAt: null, lastTryAt: null, replied: false, latest: null, reached: "todo", stageAt: null, ...activity },
});

export const salesEntry = (kind: SalesLogKind, createdAt: string, extra: Partial<SalesLogEntry> = {}): SalesLogEntry => ({
  id: `${extra.personId ?? "p1"}-${kind}-${createdAt}`,
  personId: "p1",
  kind,
  note: "",
  createdAt,
  by: null,
  ...extra,
});
