"use client";

import FilterDropdown from "@/components/ui/FilterDropdown";
import {
  CHANNEL_LABELS,
  CONTENT_CHANNELS,
  CONTENT_STAGES,
  filterItems,
  listOrder,
  NO_FILTERS,
  STAGE_LABELS,
  type ContentBoard,
  type ContentFilters,
  type ContentItem,
} from "@/lib/content-board";
import { AdminEmpty, adminTextButtonClass, T } from "../admin-ui";
import { kindLine, resultsText, scheduleText, StageTag, type Lookups } from "./content-parts";

/** The List: every item, filtered by channel, stage, campaign, owner and event; scheduled ones first, by time. */
export default function ContentList({
  board,
  names,
  filters,
  onFilters,
  onOpen,
}: {
  board: ContentBoard;
  names: Lookups;
  filters: ContentFilters;
  onFilters: (filters: ContentFilters) => void;
  onOpen: (item: ContentItem) => void;
}) {
  const items = listOrder(filterItems(board.items, filters));
  const set = <K extends keyof ContentFilters>(key: K, value: ContentFilters[K]) => onFilters({ ...filters, [key]: value });
  const filtered = Object.entries(filters).some(([, value]) => value !== "all");
  const dash = (
    <>
      <span aria-hidden="true">–</span>
      <span className="sr-only">none</span>
    </>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filters">
        <FilterDropdown label="Channel" active={filters.channel !== "all"} value={filters.channel} onChange={(e) => set("channel", e.target.value as ContentFilters["channel"])}>
          <option value="all">All channels</option>
          {CONTENT_CHANNELS.map((channel) => (
            <option key={channel} value={channel}>
              {CHANNEL_LABELS[channel]}
            </option>
          ))}
        </FilterDropdown>
        <FilterDropdown label="Stage" active={filters.stage !== "all"} value={filters.stage} onChange={(e) => set("stage", e.target.value as ContentFilters["stage"])}>
          <option value="all">All stages</option>
          {CONTENT_STAGES.map((stage) => (
            <option key={stage} value={stage}>
              {STAGE_LABELS[stage]}
            </option>
          ))}
        </FilterDropdown>
        <FilterDropdown label="Campaign" active={filters.campaign !== "all"} value={filters.campaign} onChange={(e) => set("campaign", e.target.value)}>
          <option value="all">All campaigns</option>
          {board.campaigns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
          <option value="none">No campaign</option>
        </FilterDropdown>
        <FilterDropdown label="Owner" active={filters.owner !== "all"} value={filters.owner} onChange={(e) => set("owner", e.target.value)}>
          <option value="all">Everyone</option>
          <option value={board.me}>Mine</option>
          {board.team
            .filter((person) => person.id !== board.me)
            .map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          <option value="none">No owner</option>
        </FilterDropdown>
        <FilterDropdown label="Event" active={filters.event !== "all"} value={filters.event} onChange={(e) => set("event", e.target.value)}>
          <option value="all">All events</option>
          {board.events.map((event) => (
            <option key={event.id} value={event.id}>
              {event.title}
            </option>
          ))}
        </FilterDropdown>
        {filtered && (
          <button type="button" onClick={() => onFilters(NO_FILTERS)} className={adminTextButtonClass}>
            Clear filters
          </button>
        )}
      </div>

      <p className={`${T.monoS} text-muted`} aria-live="polite">{`${items.length} ${items.length === 1 ? "item" : "items"}`}</p>

      {items.length === 0 ? (
        <AdminEmpty title={filtered ? "Nothing matches" : "Nothing here yet"}>{filtered ? "Try other filters." : "Add the first idea with New item."}</AdminEmpty>
      ) : (
        <>
          {/* From 1024px: a table. */}
          <table className="hidden w-full border-collapse text-left lg:table" data-content-table="">
            <thead>
              <tr className={`border-b border-foreground ${T.bodySStrong}`}>
                <th scope="col" className="py-2 pr-4">Title</th>
                <th scope="col" className="py-2 pr-4">Stage</th>
                <th scope="col" className="py-2 pr-4">When</th>
                <th scope="col" className="py-2 pr-4">Campaign</th>
                <th scope="col" className="py-2 pr-4">Owner</th>
                <th scope="col" className="py-2">Results</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} data-content-row={item.id} className={`border-b border-surface-border align-top ${T.bodyS}`}>
                  <td className="py-3 pr-4">
                    <button type="button" onClick={() => onOpen(item)} className={`text-left underline-offset-2 hover:underline ${T.bodySStrong}`}>
                      {item.title}
                    </button>
                    <p className="text-xs leading-[1.3] text-muted">{kindLine(item)}</p>
                    {item.eventId && names.events.get(item.eventId) && <p className="text-xs leading-[1.3]">{names.events.get(item.eventId)}</p>}
                  </td>
                  <td className="py-3 pr-4">
                    <StageTag item={item} />
                  </td>
                  <td className={`py-3 pr-4 ${T.monoS}`}>{scheduleText(item) ?? dash}</td>
                  <td className="py-3 pr-4">{(item.campaignId && names.campaigns.get(item.campaignId)) || dash}</td>
                  <td className="py-3 pr-4">{(item.ownerId && names.people.get(item.ownerId)) || dash}</td>
                  <td className={`py-3 ${T.monoS}`}>{resultsText(item) ?? dash}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {/* Below 1024px: rows. */}
          <ul className="flex flex-col lg:hidden">
            {items.map((item) => {
              const when = scheduleText(item);
              const results = resultsText(item);
              const campaign = item.campaignId ? names.campaigns.get(item.campaignId) : null;
              return (
                <li key={item.id} data-content-row={item.id} className="flex flex-col gap-1 border-b border-surface-border py-3">
                  <div className="flex items-start justify-between gap-2">
                    <button type="button" onClick={() => onOpen(item)} className={`min-h-11 text-left break-words ${T.bodySStrong}`}>
                      {item.title}
                    </button>
                    <StageTag item={item} />
                  </div>
                  <p className="text-xs leading-[1.3] text-muted">{[kindLine(item), campaign].filter(Boolean).join(" · ")}</p>
                  {when && <p className={T.monoS}>{when}</p>}
                  {results && <p className={T.monoS}>{results}</p>}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
