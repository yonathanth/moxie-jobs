"use client";

import { ArrowRight, Wand2 } from "lucide-react";
import { useState } from "react";
import { Button, ErrorText, ModalActions, Sheet } from "../ui";

/** One tap fills the box; they can still change it before sending. */
const SUGGESTIONS = [
  "Make my whole CV stronger and more professional",
  "Fix my English, grammar and spelling",
  "Write a stronger summary",
  "Add more detail to what I did in each job",
  "Make it fit the job I'm applying for",
];

/**
 * Ask AI: they say what they want, in their own words ("change my email to…",
 * "add my LinkedIn…", "make my experience stronger"), and the AI does it to
 * the whole CV (API `POST /cv/:id/ai-edit`). The editor applies the result
 * with Undo.
 */
export function AskAiSheet({
  initial = "",
  left,
  error,
  onClose,
  onSubmit,
}: {
  initial?: string;
  /** Pack-paid CVs: AI runs left on this CV (null = unmetered). */
  left: number | null;
  error: string | null;
  onClose: () => void;
  onSubmit: (request: string) => void;
}) {
  const [text, setText] = useState(initial);
  const ready = text.trim().length >= 3;
  return (
    <Sheet title="Ask AI" onClose={onClose}>
      <div className="flex items-start gap-3 rounded-2xl bg-accent-soft/60 px-3.5 py-3">
        <Wand2 className="mt-0.5 size-5 shrink-0 text-accent-strong" />
        <p className="text-[14px] leading-snug text-neutral-700">
          Tell AI what to change and it does it for you: your details, a job, your skills, the wording, anything. You can undo it.
        </p>
      </div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={5}
        autoFocus
        maxLength={1500}
        placeholder={"For example:\nChange my email to abebe@gmail.com\nAdd my LinkedIn: linkedin.com/in/abebe\nMake my sales experience sound stronger"}
        className="mt-3 w-full resize-none rounded-2xl border border-separator bg-surface p-3.5 text-[15px] leading-relaxed outline-none placeholder:text-hint-light focus:border-ink"
      />
      <p className="mb-1.5 mt-3 px-1 text-[12px] font-semibold text-hint">Or pick one</p>
      <div className="flex flex-wrap gap-1.5">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setText(s)}
            className="rounded-full border border-separator bg-surface px-3 py-1.5 text-left text-[13px] font-medium text-neutral-700 active:bg-neutral-50"
          >
            {s}
          </button>
        ))}
      </div>
      <ModalActions>
        {error && <ErrorText>{error}</ErrorText>}
        <Button variant="accent" disabled={!ready} onClick={() => onSubmit(text.trim())}>
          Make the changes
          <ArrowRight className="size-4" />
        </Button>
        {left !== null && <p className="text-center text-[12px] text-hint">{left === 1 ? "1 AI change" : `${left} AI changes`} left on this CV</p>}
      </ModalActions>
    </Sheet>
  );
}
