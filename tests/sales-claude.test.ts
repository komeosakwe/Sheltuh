import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { createSalesClaude, SalesClaudeError } from "@/lib/server/sales-claude";
import { addressesIn, createSalesMail, htmlText, ownWords, senderOf } from "@/lib/server/sales-mail";

const answering = (answer: unknown, stop_reason = "end_turn") => {
  const create = vi.fn().mockResolvedValue({ stop_reason, content: [{ type: "text", text: JSON.stringify(answer) }] });
  return { create, client: { beta: { messages: { create } } } as unknown as Pick<Anthropic, "beta"> };
};
const ENV = { SALES_CLAUDE_API_KEY: "key" };

describe("Claude sorting sales emails", () => {
  it("is off without a key", () => {
    expect(createSalesClaude({})).toBeUndefined();
  });

  it("isn't given addresses or phone numbers, and its line is tidied", async () => {
    const { create, client } = answering({ label: "meeting", summary: "  Free\non Tuesday " });
    const claude = createSalesClaude({ ...ENV, SALES_CLAUDE_MODEL: "another-model" }, client)!;
    expect(await claude.sortReply("Call me on 0412 345 678 or sam@night.test")).toEqual({ label: "meeting", summary: "Free on Tuesday" });
    const request = create.mock.calls[0][0];
    expect(request.model).toBe("another-model");
    expect(request.messages[0].content).toBe(JSON.stringify({ reply: "Call me on [number] or [email]" }));
  });

  it("an answer that was cut off, unknown or incomplete is a failure, not a guess", async () => {
    await expect(createSalesClaude(ENV, answering({ label: "no", summary: "" }, "refusal").client)!.sortReply("x")).rejects.toThrow();
    await expect(createSalesClaude(ENV, answering({ label: "maybe", summary: "" }).client)!.sortReply("x")).rejects.toThrow();
    const mail = { subject: "", snippet: "" };
    const { client } = answering({ emails: [{ number: 1, kind: "not_sales", business: "", summary: "" }] });
    await expect(createSalesClaude(ENV, client)!.findSales([mail, mail])).rejects.toThrow();
    expect(await createSalesClaude(ENV, client)!.findSales([mail])).toEqual([null]);
  });

  it.each([[429, "unavailable"], [401, "unavailable"], [402, "unavailable"], [529, "unavailable"], [undefined, "unavailable"], [400, "refused"], [413, "refused"]])(
    "an API error (%s) is told apart from an email it can't sort (%s)",
    async (status, kind) => {
      const create = vi.fn().mockRejectedValue(Object.assign(new Error("private words"), { status }));
      const claude = createSalesClaude(ENV, { beta: { messages: { create } } } as unknown as Pick<Anthropic, "beta">)!;
      const error = await claude.sortReply("x").catch((err: unknown) => err);
      expect(error).toBeInstanceOf(SalesClaudeError);
      expect(error).toMatchObject({ kind });
      expect(String(error)).not.toContain("private words");
    },
  );

  it("a request that takes too long is told apart from Claude being unreachable", async () => {
    const { default: Sdk } = await import("@anthropic-ai/sdk");
    const failing = (error: Error) => createSalesClaude(ENV, { beta: { messages: { create: vi.fn().mockRejectedValue(error) } } } as unknown as Pick<Anthropic, "beta">)!;
    await expect(failing(new Sdk.APIConnectionTimeoutError()).sortReply("x")).rejects.toMatchObject({ kind: "timeout" });
    await expect(failing(new Sdk.APIConnectionError({ message: "x" })).sortReply("x")).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("keeps nothing to click, call or sign in with from Claude's line", async () => {
    const summary = "Free 12 Jan 2027 for 200 people, see https://x.test/a?b=1 or brew.com.au, code 482913 or AB12CD34, call 0412 345 678 or sam@x.test";
    const { client } = answering({ label: "other", summary });
    expect((await createSalesClaude(ENV, client)!.sortReply("x")).summary).toBe(
      "Free 12 Jan 2027 for 200 people, see [link] or [link], code [code] or [code], call [number] or [email]",
    );
  });

  it("never sends or keeps half an emoji", async () => {
    const { client } = answering({ label: "other", summary: `${"x".repeat(199)}😀` });
    expect((await createSalesClaude(ENV, client)!.sortReply("x")).summary.isWellFormed()).toBe(true);
    expect(ownWords(`${"x".repeat(3999)}😀`).isWellFormed()).toBe(true);
  });
});

describe("reading an email", () => {
  it("keeps what they wrote, not what they answered", () => {
    expect(ownWords("Yes please\r\n\r\nOn Tue, 5 Jan 2027 at 7:00 pm, Someone\r\n<a@b.test> wrote:\r\n> Hi")).toBe("Yes please");
    expect(ownWords("On Friday I can talk.\nSam")).toBe("On Friday I can talk.\nSam");
  });

  it.each([
    ["below", "On Tue, 5 Jan 2027 at 7:00 pm, Someone\n<a@b.test> wrote:\n> Hi\n>\n> Reply stop and I won't email again\n\nstop"],
    ["below, with a gap after the heading", "On Tue, 5 Jan 2027, Someone wrote:\n\n> Hi\n\nstop"],
    ["in between", "> Hi\nstop\n> Bye"],
    ["above Outlook's rule", "stop\n\n________________________________\nFrom: Us <us@x.test>\nSent: Tuesday, 5 January 2027 7:00 PM\nSubject: Hi\n\nReply stop and I won't email again"],
    ["above Outlook's heading", "stop\n\nFrom: Us <us@x.test>\nSent: Tuesday, 5 January 2027 7:00 PM\nTo: Them\n\nReply stop and I won't email again"],
    ["above a heading with a date", "stop\n\n*From:* Us <us@x.test>\n*Date:* Tuesday, 5 January 2027\n\nReply stop"],
    ["above a German quote", "stop\n\nAm 5. Jan. 2027 um 19:00 schrieb Us <us@x.test>:\n\nReply stop"],
    ["above a French quote", "stop\n\nLe mar. 5 janv. 2027 à 19:00, Us <us@x.test> a écrit :\n\nReply stop"],
    ["above Outlook's heading in German", "stop\n\nVon: Us <us@x.test>\nGesendet: Dienstag, 5. Januar 2027 19:00\n\nReply stop"],
    ["above an old message", "stop\n-----Original Message-----\nHi"],
  ])("finds what they wrote %s", (_, text) => {
    expect(ownWords(text)).toBe("stop");
  });

  it("gives all of it when nothing is left", () => {
    expect(ownWords("> yes please\n> Sam")).toBe("> yes please\n> Sam");
    expect(ownWords("From: 5 pm\nDate: Tuesday")).toBe("From: 5 pm\nDate: Tuesday");
    expect(ownWords(" \n ")).toBe("");
  });

  it.each([
    ["below", `<div class="q">On Tue, 5 Jan 2027, Us wrote:<br></div><blockquote><p>Hi</p><blockquote>Older</blockquote>Reply stop</blockquote><p>please stop</p>`],
    ["above", `<style>p{}</style><p>please\nstop</p><blockquote>Reply stop`],
    ["above Outlook's heading", `<p>please stop</p><div><b>From:</b> Us &lt;us@x.test&gt;<br>\n<b>Sent:</b> Tuesday<br><b>To:</b> Them</div><p>Reply stop</p>`],
  ])("the same in HTML: %s", (_, html) => {
    expect(ownWords(htmlText(html))).toBe("please stop");
  });

  it("doesn't take the end of an address with an apostrophe for someone else's", () => {
    expect(addressesIn("Pat <o'brien@pub.test>, 'sam@x.test' <sam@x.test>, 'kim@x.test'")).toEqual(["sam@x.test", "kim@x.test"]);
  });

  it.each([
    ['"boss@us.test" <real@x.test>', "real@x.test"],
    ["boss@us.test <real@x.test>", "real@x.test"],
    ["<boss@us.test> <real@x.test>", "real@x.test"],
    ["real@x.test (<boss@us.test>)", "real@x.test"],
    ["(boss@us.test (or <boss@us.test>)) <real@x.test>", "real@x.test"],
    ['"a \\" <boss@us.test>" <real@x.test>', "real@x.test"],
    ['"Never closed <boss@us.test>', ""],
    ["one@x.test, two@x.test", ""],
  ])("reads who %s is from as %s", (header, address) => {
    expect(senderOf(header)).toBe(address);
  });

  it("takes no longer over hostile mail than over any other", () => {
    const n = 200_000;
    const bodies = ["<".repeat(n), "<style".repeat(n / 6), "<head>".repeat(n / 6), "<blockquote ".repeat(n / 12), "<br ".repeat(n / 4), "<p>".repeat(n / 3), "&lt;".repeat(n / 4)];
    const headers = ["a".repeat(n), "a@".repeat(n / 2), "<".repeat(n), '"'.repeat(n + 1), '\\"'.repeat(n / 2), `"${'\\"'.repeat(n / 2)}`, "(".repeat(n), "'".repeat(n), " ".repeat(n)];
    const texts = ["\n".repeat(n), "From: a\n".repeat(n / 8), "On a wrote:\n".repeat(n / 12), " ".repeat(n), "On ".repeat(n / 3), "wrote: ".repeat(n / 7), "On it goes\nschrieb ".repeat(n / 20)];
    for (const [work, inputs] of [[(s: string) => ownWords(htmlText(s)), bodies], [addressesIn, headers], [senderOf, headers], [ownWords, texts]] as const) {
      for (const input of inputs) {
        const started = performance.now();
        work(input);
        expect(performance.now() - started, input.slice(0, 20)).toBeLessThan(1_000);
      }
    }
  });

  it("the link stays off with a setting missing or a bad key", () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(createSalesMail({ SALES_GOOGLE_CLIENT_ID: "a", SALES_GOOGLE_CLIENT_SECRET: "b" })).toBeUndefined();
    expect(createSalesMail({ SALES_GOOGLE_CLIENT_ID: "a", SALES_GOOGLE_CLIENT_SECRET: "b", SALES_MAIL_KEY: "short" })).toBeUndefined();
    quiet.mockRestore();
  });
});
