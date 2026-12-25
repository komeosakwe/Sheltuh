import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { createSalesClaude } from "@/lib/server/sales-claude";
import { createSalesMail, ownWords } from "@/lib/server/sales-mail";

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
    const mail = { domain: "a.test", name: "", subject: "", snippet: "" };
    const { client } = answering({ emails: [{ number: 1, kind: "not_sales", business: "", summary: "" }] });
    await expect(createSalesClaude(ENV, client)!.findSales([mail, mail])).rejects.toThrow();
    expect(await createSalesClaude(ENV, client)!.findSales([mail])).toEqual([null]);
  });
});

describe("reading an email", () => {
  it("keeps what they wrote, not what they answered", () => {
    expect(ownWords("Yes please\r\n\r\nOn Tue, 5 Jan 2027 at 7:00 pm, Someone\r\n<a@b.test> wrote:\r\n> Hi")).toBe("Yes please");
    expect(ownWords("On Friday I can talk.\nSam")).toBe("On Friday I can talk.\nSam");
  });

  it("the link stays off with a setting missing or a bad key", () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(createSalesMail({ SALES_GOOGLE_CLIENT_ID: "a", SALES_GOOGLE_CLIENT_SECRET: "b" })).toBeUndefined();
    expect(createSalesMail({ SALES_GOOGLE_CLIENT_ID: "a", SALES_GOOGLE_CLIENT_SECRET: "b", SALES_MAIL_KEY: "short" })).toBeUndefined();
    quiet.mockRestore();
  });
});
