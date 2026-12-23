import { CV_PACK_CONTENTS, CV_PACKS, PLAN_NAME, type CvPackId } from "./plans";

/**
 * The bot's marketing messages: a picture (drawn by the web app at `image`),
 * a short HTML caption and Mini App buttons (`path` under WEB_APP_URL).
 * Pure, shared by the worker (which sends them) and the API (admin preview).
 *
 *   upgrade  A   Pro: what you get                      free users
 *   cv       B1  make + tailor a CV (first ones free)    free users who still have their free CVs
 *   packs    B2  CV packs                               anyone out of CVs (free tiers / allowance used)
 *   cap      C   alert limit reached today               free users
 *   premium  D   a premium job matched (locked)          free users
 *   renew_*      plan ends soon / has ended             paid users
 */

export type PromoKind = "upgrade" | "cv" | "packs" | "cap" | "premium" | "renew_soon" | "renew_lapsed";

export interface BotPhotoMessage {
  /** Path (and query) of the picture on the web app, e.g. "/og/msg/upgrade?price=199". */
  image: string;
  caption: string;
  buttons: { text: string; path: string }[][];
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Africa/Addis_Ababa" });

export function upgradePromo(price: number): BotPhotoMessage {
  return {
    image: `/og/msg/upgrade?price=${price}`,
    caption: [
      "<b>Get every job that fits you, the moment it's posted</b>",
      "",
      "With Pro:",
      "• No daily limit on job alerts",
      "• NGO, UN, embassy and jobs abroad",
      "• New and tailored CVs every month",
      "",
      `From ${price} Br a month.`,
    ].join("\n"),
    buttons: [[{ text: "Subscribe", path: "/app/plans" }]],
  };
}

/** CBE Mobile Banking is accepted (sent by hand, Admin → Broadcast). In Amharic, on the user's request (2026-12-23). */
export function cbePromo(price: number): BotPhotoMessage {
  return {
    image: `/og/msg/cbe?price=${price}`,
    caption: [
      "<b>በCBE Mobile Banking ክፍያ መቀበል ጀምረናል</b>",
      "",
      "አሁን ከCBE አካውንትዎ በቀላሉ ከፍለው፦",
      "• ያለ ዕለታዊ ገደብ የሥራ ማሳወቂያ ያግኙ",
      "• የNGO፣ የኤምባሲ እና የውጭ አገር ሥራዎችን ይመልከቱ",
      "• በየወሩ አዲስ CV ያዘጋጁ",
      "",
      `በወር ከ${price} ብር ጀምሮ።`,
    ].join("\n"),
    buttons: [[{ text: "በCBE ይክፈሉ", path: "/app/plans" }]],
  };
}

export function cvPromo(): BotPhotoMessage {
  return {
    image: "/og/msg/cv",
    caption: [
      "<b>A CV made for every job you apply to</b>",
      "",
      "Make your CV in a few minutes, then tailor it to any job in one tap. Your first CV and your first tailored CV are free.",
    ].join("\n"),
    buttons: [[{ text: "Make my CV", path: "/app/cvs" }, { text: "Tailor it to a job", path: "/app/jobs?scope=for_you" }]],
  };
}

/** To people whose first CV was locked: it's free now (the API unlocks it when they open it). */
export function cvReadyPromo(): BotPhotoMessage {
  return {
    image: "/og/msg/cvready",
    caption: [
      "<b>Your CV is ready to download, free</b>",
      "",
      "The CV you made with us is unlocked. Open it, check it, and we'll send you the PDF right here in the chat.",
    ].join("\n"),
    buttons: [[{ text: "Download my CV", path: "/app/cvs" }]],
  };
}

export function packsPromo(prices: Record<CvPackId, number>): BotPhotoMessage {
  return {
    image: `/og/msg/packs?p=${CV_PACKS.map((id) => prices[id]).join(",")}`,
    caption: [
      "<b>More CVs, whenever you need them</b>",
      "",
      ...CV_PACKS.map((id) => {
        const p = CV_PACK_CONTENTS[id];
        return `• ${p.name}: ${p.newCvs} new and ${p.tailored} tailored CVs · ${prices[id]} Br`;
      }),
      "",
      "Credits never expire.",
    ].join("\n"),
    buttons: [[{ text: "See CV packs", path: "/app/plans?show=packs" }]],
  };
}

/**
 * Sent once, right after a free user's last full alert of the day (worker sender): they've reached the limit,
 * the next matches still come (in full, with the apply button locked), and subscribing lets them apply to all.
 */
export function limitReachedPromo(dailyCap: number): BotPhotoMessage {
  return {
    image: `/og/msg/cap?cap=${dailyCap}`,
    caption: [
      `<b>You've had today's ${dailyCap} free alerts</b>`,
      "",
      "You'll still get your next matches here and can read them in full. Applying to them needs a subscription.",
      "",
      "Subscribe to apply to every match, the moment it's posted.",
    ].join("\n"),
    buttons: [[{ text: "Subscribe", path: "/app/plans" }]],
  };
}

/** A premium job (NGO, UN/AU/embassy, international company, abroad) the free plan locked. Never names the employer. */
export function premiumPromo(job: { id: string; title: string; kind: string | null; location: string | null; deadline: Date | null }): BotPhotoMessage {
  const meta = [job.kind, job.location, job.deadline ? `apply by ${day(job.deadline)}` : null].filter(Boolean).join(" · ");
  return {
    image: `/og/msg/premium?job=${job.id}`,
    caption: [
      "<b>An NGO, embassy or international job matched you</b>",
      "",
      `<b>${esc(job.title)}</b>`,
      ...(meta ? [esc(meta)] : []),
      "",
      "Subscribe to see the employer and how to apply, and get jobs like this the moment they're posted.",
    ].join("\n"),
    buttons: [[{ text: "See the job", path: `/app/jobs/${job.id}` }, { text: "Subscribe to see details", path: `/app/jobs/${job.id}?subscribe=1` }]],
  };
}

export function renewPromo(plan: "pro" | "career", until: Date, lapsed: boolean): BotPhotoMessage {
  const name = PLAN_NAME[plan];
  return {
    image: `/og/msg/renew?plan=${plan}&until=${until.toISOString().slice(0, 10)}${lapsed ? "&lapsed=1" : ""}`,
    caption: lapsed
      ? [`<b>Your ${name} has ended</b>`, "", "You're back on the free plan: a daily alert limit and no NGO, embassy or international jobs. Renew to get them back."].join("\n")
      : [`<b>Your ${name} ends on ${day(until)}</b>`, "", "Renew to keep every alert and NGO, embassy and international job coming. The new time is added to what you have left."].join("\n"),
    buttons: [[{ text: `Renew ${name}`, path: "/app/plans" }]],
  };
}

/** Pictures for the main moments (the captions live with the bot copy). */
/**
 * Bump when the pictures change (a rename, a new look). Telegram keeps a picture it fetched by link (shares use
 * photo_url) under that exact link, so a new version tag in the link makes it fetch the new picture.
 */
export const CARD_VERSION = "gursha5";

/** A picture link with the version tag, for anything Telegram fetches or we upload. */
export function versionedCardUrl(pathOrUrl: string, base: string): string {
  const url = /^https?:\/\//.test(pathOrUrl) ? pathOrUrl : `${base.replace(/\/$/, "")}/${pathOrUrl.replace(/^\//, "")}`;
  return `${url}${url.includes("?") ? "&" : "?"}v=${CARD_VERSION}`;
}

export const MOMENT_IMAGES = {
  welcome: "/og/msg/welcome",
  setup: "/og/msg/setup",
  allSet: "/og/msg/allset",
  plan: (plan: "pro" | "career", until: Date) => `/og/msg/plan?plan=${plan}&until=${until.toISOString().slice(0, 10)}`,
  job: (jobId: string) => `/j/${jobId}/share.jpg`,
};

/** The one reminder for people who never finished setup (sent with the setup picture). */
export function setupReminderText(firstName: string | null): string {
  const name = firstName ? `, ${firstName.replace(/[<>&]/g, "")}` : "";
  return [
    `<b>Your job alerts aren't set up yet${name}</b>`,
    "",
    "Tell me your profession and where you want to work, and I'll send you matching jobs the moment they're posted.",
    "",
    "It takes less than a minute.",
  ].join("\n");
}


/** "Share Gursha Jobs" (Profile): one message per purpose, each a picture with a button into the right place. */
export const SHARE_APP_KINDS = ["general", "jobs", "cv_create", "cv_improve", "premium"] as const;
export type ShareAppKind = (typeof SHARE_APP_KINDS)[number];

/** Where a share's button lands in the Mini App (t.me/<bot>?startapp=<kind>; SessionGate routes it). */
/** startapp=<param> → Mini App route: the share kinds, plus links in bot messages ("plans"). */
export const START_APP_ROUTES: Record<ShareAppKind | "plans" | "cvs" | "preferences", string> = {
  plans: "/app/plans",
  cvs: "/app/cvs",
  preferences: "/app/preferences",
  general: "/app",
  jobs: "/app/jobs?scope=for_you",
  cv_create: "/app/cvs?new=create",
  cv_improve: "/app/cvs?new=improve",
  premium: "/app/jobs?scope=all&employers=ngo,international,foreign",
};

export interface ShareAppMessage {
  image: string;
  caption: string;
  button: string;
}

export const SHARE_APP_MESSAGES: Record<ShareAppKind, ShareAppMessage> = {
  general: {
    image: "/og/msg/welcome",
    caption:
      "<b>Gursha Jobs: jobs in Ethiopia that fit you</b>\n\nGet matching jobs the moment they're posted, and a CV made for every job you apply to. Free on Telegram.",
    button: "Open Gursha Jobs",
  },
  jobs: {
    image: "/og/msg/jobs",
    caption:
      "<b>Get jobs that fit you, the moment they're posted</b>\n\nTell it the jobs you want once. Gursha Jobs checks Ethiopia's job channels and websites and sends you every match.",
    button: "Find jobs for me",
  },
  cv_create: {
    image: "/og/msg/create",
    caption: "<b>Make a strong CV in minutes</b>\n\nTell it about your work in plain words, in English or Amharic, and get a professional CV. Your first one is free.",
    button: "Make my CV",
  },
  cv_improve: {
    image: "/og/msg/improve",
    caption: "<b>Make your CV stand out</b>\n\nUpload your CV and get a stronger version in minutes, then tailor it to any job in one tap.",
    button: "Improve my CV",
  },
  premium: {
    image: "/og/msg/intl",
    caption:
      "<b>NGO, UN, embassy and international jobs</b>\n\nGet them the moment they're posted, matched to you, from Ethiopia's job channels and websites.",
    button: "See these jobs",
  },
};
