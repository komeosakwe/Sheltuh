import OrganiserProfileLayout, {
  PROFILE_BIO,
  PROFILE_FACTS,
  PROFILE_TAGS,
} from "@/components/organisers/OrganiserProfileLayout";
import { FollowRowPlaceholder } from "@/components/organisers/FollowButton";

/** A grey bar one line of the surrounding text tall, inset so it reads as a line of type. */
function Bar({ className }: { className: string }) {
  return (
    <span className={`flex h-lh max-w-full items-center ${className}`}>
      <span className="h-3/5 w-full rounded-sm bg-surface" />
    </span>
  );
}

/**
 * The organiser profile while it loads: the page's own layout with grey boxes
 * where the cover, picture, name, facts, a row of tags, a line of bio and the
 * two buttons will be, so nothing already in place moves when they arrive. The
 * back link and "Organiser" are the real ones. A status says it's loading.
 */
export default function OrganiserProfileSkeleton() {
  return (
    <>
      <p role="status" className="sr-only">
        Loading organiser…
      </p>
      <OrganiserProfileLayout
        cover={<div data-organiser-cover="" className="aspect-7/2 max-h-90 w-full bg-surface" />}
        picture={<div className="size-20 rounded-dot bg-surface-border md:size-32 xl:size-40" />}
        name={
          <div aria-hidden="true" className="host-name">
            <Bar className="w-40 md:w-64" />
          </div>
        }
        facts={
          <div aria-hidden="true" className={PROFILE_FACTS}>
            <Bar className="w-36" />
          </div>
        }
        tags={
          <div aria-hidden="true" className={PROFILE_TAGS}>
            <span className="h-6 w-20 rounded-badge bg-surface" />
            <span className="h-6 w-16 rounded-badge bg-surface" />
          </div>
        }
        bio={
          <div aria-hidden="true" className={PROFILE_BIO}>
            <Bar className="w-64" />
          </div>
        }
        actions={<FollowRowPlaceholder />}
      />
    </>
  );
}
