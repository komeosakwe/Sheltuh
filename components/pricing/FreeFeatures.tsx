import { FREE_GROUPS } from "./pricing-content";

/** Everything a host gets on Free today, as three plain lists. Every plan has these, so they aren’t in the comparison. */
export default function FreeFeatures({ className = "" }: { className?: string }) {
  return (
    <section aria-labelledby="free-features-title" className={className}>
      <h2 id="free-features-title" className="heading-xl">
        Everything in Free
      </h2>
      <p className="mt-4 body-l font-medium text-muted">Included in every plan.</p>
      <div className="mt-8 grid gap-x-8 gap-y-10 md:grid-cols-3">
        {FREE_GROUPS.map((group) => (
          <div key={group.title} className="border-t border-foreground pt-4">
            <h3 className="heading-h4">{group.title}</h3>
            <ul className="mt-3 flex flex-col gap-2 body-m">
              {group.features.map((feature) => (
                <li key={feature}>{feature}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
