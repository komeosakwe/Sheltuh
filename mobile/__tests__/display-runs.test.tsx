import { render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { displayFont, fonts } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { displayRuns } from "~/ui/display-runs";

describe("Bootzy's missing characters", () => {
  it("keeps a name Bootzy draws in one run", () => {
    expect(displayRuns("Here & Now")).toEqual([{ text: "Here & Now", bootzy: true }]);
    expect(displayRuns("Café Ünter – “Live”")).toEqual([{ text: "Café Ünter – “Live”", bootzy: true }]);
  });

  it("splits out ·, …, →, × and macrons for Instrument Sans", () => {
    expect(displayRuns("Late · Night")).toEqual([
      { text: "Late ", bootzy: true },
      { text: "·", bootzy: false },
      { text: " Night", bootzy: true },
    ]);
    expect(displayRuns("A…B→C×Dā").filter((run) => !run.bootzy).map((run) => run.text)).toEqual(["…", "→", "×", "ā"]);
  });

  it("composes an accent typed separately, so é stays in Bootzy", () => {
    expect(displayRuns("Cafe\u0301")).toEqual([{ text: "Café", bootzy: true }]);
  });

  it("sets those characters in Instrument Sans Bold inside a Bootzy line, and reads as one string", async () => {
    await render(<AppText variant="fDisplayS">Here · Now</AppText>);
    const line = screen.getByText("Here · Now");
    expect(StyleSheet.flatten(line.props.style)).toMatchObject({ fontFamily: displayFont, fontSize: 30 });
    expect(StyleSheet.flatten(screen.getByText("·").props.style)).toMatchObject({ fontFamily: fonts.bold });
  });

  it("leaves other styles alone", async () => {
    await render(<AppText variant="fBodyS">Here · Now</AppText>);
    expect(screen.getByText("Here · Now").props.children).toBe("Here · Now");
  });
});
