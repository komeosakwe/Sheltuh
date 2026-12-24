import type { ReactNode } from "react";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { PRO_MAILTO } from "./pricing-content";

const QUESTIONS: readonly { question: string; answer: ReactNode }[] = [
  { question: "When does Pro start?", answer: "We don’t have a date yet. Until it’s ready, you can’t buy it or use it." },
  { question: "Will Free change when Pro starts?", answer: "No. Everything in Free stays free." },
  {
    question: "Who pays the ticket fee?",
    answer:
      "You choose for each ticket type. If your buyer covers it, it’s included in the price they see. If you cover it, it comes out of your ticket sales.",
  },
  {
    question: "How do I hear when Pro is ready?",
    answer: (
      <>
        Email{" "}
        <a href={PRO_MAILTO} className="wrap-anywhere underline underline-offset-4 hover:decoration-2">
          {SUPPORT_EMAIL}
        </a>{" "}
        and ask us to tell you.
      </>
    ),
  },
];

export default function PricingQuestions({ className = "" }: { className?: string }) {
  return (
    <section aria-labelledby="pricing-questions-title" className={`lg:grid lg:grid-cols-12 lg:gap-8 ${className}`.trim()}>
      <h2 id="pricing-questions-title" className="heading-xl lg:col-span-5">
        Good to know
      </h2>
      <div className="mt-8 border-b border-surface-border lg:col-span-7 lg:mt-0">
        {QUESTIONS.map(({ question, answer }) => (
          <div key={question} className="border-t border-surface-border py-6">
            <h3 className="heading-h3">{question}</h3>
            <p className="mt-2 max-w-2xl body-m text-muted">{answer}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
