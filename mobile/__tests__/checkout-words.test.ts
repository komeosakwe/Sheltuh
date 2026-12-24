import { HOST_DETAILS_NOTICE } from "~/fan/checkout/words";
import { DETAILS_NOTICE } from "~/shared";

describe("the app checkout's words", () => {
  it("says who sees the buyer's details as the web does, with the organiser called the host", () => {
    // The web's words with that one word swapped, and nothing else: a change to the web's notice fails here.
    expect(DETAILS_NOTICE.split("organiser")).toHaveLength(2);
    expect(DETAILS_NOTICE.replace("organiser", "host")).toBe(HOST_DETAILS_NOTICE);
    expect(HOST_DETAILS_NOTICE).toBe("Your name and email are shared with the host of this event.");
  });
});
