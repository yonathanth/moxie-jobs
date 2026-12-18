/** Where a job's Apply button leads (used by the bot card, the job page and the click-tracking redirect). */

/**
 * Job boards and aggregators: a link to one of these is a listing that points elsewhere, never the employer's
 * application page. Sources' own website domains are added at ingestion (worker normalize).
 */
export const JOB_BOARD_HOSTS = [
  "t.me",
  "telegram.me",
  "ethiojobs.net",
  "hahu.jobs",
  "geezjobs.com",
  "effoysira.com",
  "elelanajobs.com",
  "kebenajobs.com",
  "afriworket.com",
  "etcareers.com",
  "harmeejobs.com",
  "reportervacancy.com",
  "ethiopianreporterjobs.com",
  "ethioworks.com",
  "shegerjobs.com",
  "abayjobs.com",
  "merihjobs.com",
  "palmjobs.et",
  "srafelagi.com",
];

/** The host of an http(s) link, without "www."; null when it isn't one. */
export function hostOf(url: string): string | null {
  const m = /^https?:\/\/([^/?#:\s]+)/i.exec(url.trim());
  return m ? m[1]!.toLowerCase().replace(/^www\./, "") : null;
}

/** True for job boards / aggregators (and for anything unparseable: never trusted as an employer link). */
export function isJobBoardUrl(url: string, extraHosts: string[] = []): boolean {
  const host = hostOf(url);
  if (!host) return true;
  return [...JOB_BOARD_HOSTS, ...extraHosts].some((h) => host === h || host.endsWith(`.${h}`));
}

export interface ApplyFields {
  applyMethod: string;
  applyUrl: string | null;
  applyEmail: string | null;
  applyTelegram: string | null;
  sourceUrl: string;
}

export interface ApplyTarget {
  /** URL the button opens. */
  url: string;
  /** Button label. */
  label: string;
}

export function applyTarget(job: ApplyFields): ApplyTarget {
  // Older jobs may have saved a job-board link as the "apply" link: that's a listing, not the employer's page.
  if (job.applyMethod === "url" && job.applyUrl && !isJobBoardUrl(job.applyUrl)) return { url: job.applyUrl, label: "Apply" };
  if (job.applyMethod === "telegram" && job.applyTelegram) {
    return { url: `https://t.me/${job.applyTelegram.replace(/^@/, "")}`, label: "Apply" };
  }
  // No exact application link (email, phone, in person, or only via the job board): the original post has the details.
  return { url: job.sourceUrl, label: "View job" };
}

/**
 * The job page's main button: straight to the employer when we can (their application page or Telegram,
 * an email, a phone number), else the original post. "View on <source>" stays as a small link under it.
 */
export type ApplyRoute =
  | { kind: "link"; url: string }
  | { kind: "email"; email: string }
  | { kind: "phone"; phone: string }
  | { kind: "source" };

export function applyRoute(job: ApplyFields & { applyPhone: string | null }): ApplyRoute {
  const target = applyTarget(job);
  if (target.label === "Apply") return { kind: "link", url: target.url };
  if (job.applyMethod === "email" && job.applyEmail) return { kind: "email", email: job.applyEmail };
  if (job.applyMethod === "phone" && job.applyPhone) return { kind: "phone", phone: job.applyPhone };
  return { kind: "source" };
}

export type ApplyKind = ApplyRoute["kind"];

/**
 * The locked apply button on a match over today's free limit (job page and bot card): says what subscribing
 * reveals, by how the job is applied to.
 */
export function lockedApplyLabel(kind: ApplyKind): string {
  switch (kind) {
    case "link":
      return "Subscribe to apply";
    case "email":
      return "Subscribe to see the email";
    case "phone":
      return "Subscribe to see the number";
    default:
      return "Subscribe to see the source";
  }
}

const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const URL_RE = /\b(?:https?:\/\/|www\.)\S+|\b(?:t|telegram)\.me\/\S+/gi;
const HANDLE_RE = /(^|[\s(])@[A-Za-z]\w{3,}/g;
// 9–15 digits with spaces, dots, dashes or brackets between them: phone numbers, not years ("2015-2024") or pay ("10,000").
const PHONE_RE = /(?:\+|\()?\d[\d\s().-]{7,}\d/g;
const HIDDEN = "[hidden]";

/** True when the text holds an email, link, Telegram handle or phone number. */
export function hasContact(text: string): boolean {
  return redactContacts(text) !== text;
}

/**
 * Removes how to reach the employer from job text shown on a locked match (over today's free limit): emails,
 * links, Telegram handles and phone numbers become "[hidden]". Pure; unit-tested.
 */
export function redactContacts(text: string): string {
  return text
    .replace(EMAIL_RE, HIDDEN)
    .replace(URL_RE, HIDDEN)
    .replace(HANDLE_RE, (_m, lead: string) => `${lead}${HIDDEN}`)
    .replace(PHONE_RE, (m) => {
      const digits = m.replace(/\D/g, "").length;
      return digits >= 9 && digits <= 15 ? HIDDEN : m;
    });
}
