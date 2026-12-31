import type { CSSProperties, Ref } from "react";

/** Smaller for longer names (of --name-size, 40px on phones and 56px from 768px): up to 20 characters, 30, 60, then the rest. */
function nameScale(length: number): number {
  if (length <= 20) return 1;
  if (length <= 30) return 0.8;
  if (length <= 60) return 0.6;
  return 0.5;
}

/**
 * The organiser's name, the profile's h1: Bootzy, exactly as they typed it
 * (`host-name`, app/globals.css). A long name takes a smaller size, and its
 * longest word is kept whole where the space beside the picture allows;
 * anything longer wraps. `headingRef` makes it focusable from script.
 */
export default function OrganiserName({ name, headingRef }: { name: string; headingRef?: Ref<HTMLHeadingElement> }) {
  const longestWord = Math.max(1, ...name.split(/[\s-]+/).map((word) => [...word].length));
  return (
    <h1
      ref={headingRef}
      tabIndex={headingRef ? -1 : undefined}
      className="host-name outline-offset-2"
      style={{ "--name-scale": String(nameScale([...name].length)), "--name-word": String(longestWord) } as CSSProperties}
    >
      {name}
    </h1>
  );
}
