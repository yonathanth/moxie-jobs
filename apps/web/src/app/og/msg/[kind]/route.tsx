import { createHmac, timingSafeEqual } from "node:crypto";
import { CV_PACK_CONTENTS, CV_PACKS, PAY_FAIL_REASONS, PLAN_NAME, parseRetry, walletName, type PayFailReason, type PublicJobDto } from "@ethio/shared";
import { getPublicJob, shortDate } from "@/lib/publicJob";
import {
  ACCENT,
  ACCENT_SOFT,
  ACCENT_STRONG,
  CBE_URI,
  Chip,
  EMERALD,
  EMERALD_SOFT,
  Frame,
  Headline,
  HINT,
  ICONS,
  INK,
  LINE,
  Perks,
  Sub,
  cardResponse,
  LOGO_URI,
  MOXIE_URI,
} from "@/lib/og/kit";
import { APP_NAME } from "@/lib/config";

/**
 * The pictures on the bot's messages (marketing and the main moments), one per
 * kind. Inputs are a few small query values (numbers, a plan, a date, a job id),
 * never free text (the hiring card's employer name is signed), so the route can't be used to print arbitrary words on our brand.
 *
 *   /og/msg/upgrade?price=199    /og/msg/cv     /og/msg/packs?p=99,199,349
 *   /og/msg/cap?n=4&cap=10       /og/msg/premium?job=<id>    /og/msg/missed?n=12 (evening roundup)
 *   /og/msg/hiring?job=<id>&by=<employer>&sig=<hmac>  (signed by the worker)
 *   /og/msg/cbe?price=199 (CBE Mobile Banking is accepted, in Amharic)
 *   /og/msg/welcome  /og/msg/setup  /og/msg/allset
 *   /og/msg/plan?plan=pro&until=2026-12-25   /og/msg/renew?plan=pro&until=…[&lapsed=1]
 *   /og/msg/retry?r=pin&p=pro_month&a=199&w=telebirr  (failed-payment message; known values only)
 */

const int = (v: string | null, min: number, max: number, fallback: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};
const planOf = (v: string | null): "pro" | "career" => (v === "career" ? "career" : "pro");
const dateOf = (v: string | null) => (v && !Number.isNaN(Date.parse(v)) ? shortDate(new Date(v).toISOString()) : null);

export async function GET(req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  const q = new URL(req.url).searchParams;

  switch (kind) {
    case "upgrade": {
      const price = int(q.get("price"), 1, 100_000, 199);
      return cardResponse(
        <Frame badge={{ text: "Pro" }} moxie footer={{ note: `Pro from ${price} Br a month` }}>
          <Headline>Every job that fits you, the moment it&apos;s posted</Headline>
          <Perks items={["No daily limit on job alerts", "NGO, UN, embassy and jobs abroad", "New and tailored CVs every month"]} />
        </Frame>,
      );
    }

    // In Amharic. No negative letter spacing: it crowds Ethiopic letters.
    case "cbe": {
      const price = int(q.get("price"), 1, 100_000, 199);
      return cardResponse(
        <Frame badge={{ text: "አዲስ" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontFamily: "Geist, Noto Sans Ethiopic" }}>
            <div style={{ display: "flex", flexDirection: "column", width: 690 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
                {/* eslint-disable-next-line @next/next/no-img-element -- next/og */}
                <img src={CBE_URI} width={104} height={104} alt="" />
                <div style={{ display: "flex", fontSize: 40, fontWeight: 700 }}>በCBE Mobile Banking</div>
              </div>
              <div style={{ display: "flex", marginTop: 24, fontSize: 66, fontWeight: 700, lineHeight: 1.25 }}>ክፍያ መቀበል ጀምረናል!</div>
              <div style={{ display: "flex", marginTop: 14, fontSize: 32, lineHeight: 1.4, color: HINT }}>ከCBE አካውንትዎ በቀላሉ ይክፈሉ</div>
              <div style={{ display: "flex", marginTop: 30 }}>
                <div style={{ display: "flex", padding: "16px 32px", borderRadius: 16, background: ACCENT, color: "white", fontSize: 32, fontWeight: 700 }}>{`በወር ከ${price} ብር ጀምሮ`}</div>
              </div>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element -- next/og */}
            <img src={MOXIE_URI} width={370} height={370} alt="" />
          </div>
        </Frame>,
      );
    }

    case "cv":
      return cardResponse(
        <Frame footer={{ note: "Your first CV and first tailored CV are free", cta: "Make my CV" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <Headline size={60} max={620}>A CV made for every job you apply to</Headline>
              <Sub max={600}>Make your CV in minutes, then tailor it to any job in one tap.</Sub>
            </div>
            <CvSheet />
          </div>
        </Frame>,
      );

    case "cvready":
      return cardResponse(
        <Frame footer={{ note: "Free to download, no payment needed", cta: "Download my CV" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <Headline size={62} max={600}>Your CV is ready to download</Headline>
              <Sub max={580}>The CV you made with us is unlocked. We send the PDF right to your chat.</Sub>
            </div>
            <CvSheet stamp="Unlocked" />
          </div>
        </Frame>,
      );

    case "packs": {
      const prices = (q.get("p") ?? "").split(",").map((x) => int(x, 1, 100_000, 0));
      return cardResponse(
        <Frame footer={{ note: "Credits never expire", cta: "See CV packs" }}>
          <Headline size={56} max={1080}>More CVs, whenever you need them</Headline>
          <div style={{ display: "flex", gap: 20, marginTop: 34 }}>
            {CV_PACKS.map((id, i) => {
              const p = CV_PACK_CONTENTS[id];
              const best = i === 1;
              return (
                <div
                  key={id}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    width: 330,
                    padding: "24px 26px",
                    borderRadius: 22,
                    border: `2px solid ${best ? ACCENT : LINE}`,
                    background: best ? ACCENT_SOFT : "white",
                  }}
                >
                  <div style={{ display: "flex", fontSize: 30, fontWeight: 700 }}>{p.name}</div>
                  <div style={{ display: "flex", marginTop: 8, fontSize: 24, color: HINT }}>{`${p.newCvs} new · ${p.tailored} tailored`}</div>
                  <div style={{ display: "flex", marginTop: 18, fontSize: 40, fontWeight: 700, color: best ? ACCENT_STRONG : INK }}>
                    {prices[i] ? `${prices[i]} Br` : ""}
                  </div>
                </div>
              );
            })}
          </div>
        </Frame>,
      );
    }

    // The free daily limit was just reached (sent once, after the last full alert of the day).
    case "cap": {
      const cap = int(q.get("cap"), 1, 999, 5);
      return cardResponse(
        <Frame badge={{ text: "Today" }} footer={{ note: "Subscribe to apply to every match, with no daily limit", cta: "Subscribe" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <Headline size={62} max={560}>{`You've had today's ${cap} free alerts`}</Headline>
              <Sub max={540}>You can still read new matches. Applying to them needs a subscription.</Sub>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              {[0, 1, 2].map((i) => (
                <LockedRow key={i} faded={i > 0} />
              ))}
            </div>
          </div>
        </Frame>,
      );
    }

    case "missed": {
      const n = int(q.get("n"), 1, 999, 3);
      return cardResponse(
        <Frame badge={{ text: "Today" }} footer={{ note: "Subscribe to get every match the moment it's posted", cta: "See jobs" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <Headline size={62} max={560}>{`${n} more matching ${n === 1 ? "job" : "jobs"} today`}</Headline>
              <Sub max={540}>They matched you after today&apos;s alerts. They&apos;re all in the app.</Sub>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              {[0, 1, 2].map((i) => (
                <LockedRow key={i} faded={i > 0} />
              ))}
            </div>
          </div>
        </Frame>,
      );
    }

    // A kind of job the free plan lacks: "UNICEF is hiring:" + the title ("An NGO" when the post names no one).
    case "premium": {
      const job = await getPublicJob(q.get("job") ?? "");
      return cardResponse(
        <Frame
          badge={{ text: "Matched to you" }}
          footer={{
            note: (
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                {/* eslint-disable-next-line @next/next/no-img-element -- next/og */}
                <img src={ICONS.lock()} width={26} height={26} alt="" />
                Subscribe to see the requirements and how to apply
              </div>
            ),
            cta: "Subscribe to see details",
          }}
        >
          {job ? (
            <Hiring who={job.hirer} title={job.title} facts={factsOf(job)} />
          ) : (
            <Headline size={64} max={1072}>An NGO, embassy or international job matched you</Headline>
          )}
        </Frame>,
      );
    }

    // The same picture for plans that include these jobs, naming the employer: "UNICEF is hiring:".
    // The name comes from the worker, signed (CARD_SIGNING_SECRET), so the route can't print other words
    // and doesn't reveal the employer of a job to anyone who just has its id.
    case "hiring": {
      const id = q.get("job") ?? "";
      const by = q.get("by") ?? "";
      if (!by || by.length > 120 || !validSignature(`${id}|${by}`, q.get("sig"))) return new Response("Not found", { status: 404 });
      const job = await getPublicJob(id);
      if (!job) return new Response("Not found", { status: 404 });
      return cardResponse(
        <Frame badge={{ text: "Matched to you" }} footer={{ cta: "See details" }}>
          <Hiring who={by} title={job.title} facts={factsOf(job)} />
        </Frame>,
      );
    }

    case "welcome":
      return cardResponse(
        <Frame moxie>
          <Headline size={66} max={820}>Jobs that fit you, the moment they&apos;re posted</Headline>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 14, marginTop: 34, maxWidth: 720 }}>
            <Chip>Matched to you</Chip>
            <Chip>Every source in one place</Chip>
            <Chip>A CV for every job</Chip>
          </div>
        </Frame>,
      );

    case "setup":
      return cardResponse(
        <Frame footer={{ note: "It takes less than a minute", cta: "Set up my alerts" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <Headline size={60} max={560}>Your job alerts are less than a minute away</Headline>
              <Sub max={540}>Tell us the jobs you want. We send every match the moment it&apos;s posted.</Sub>
            </div>
            <SampleAlert />
          </div>
        </Frame>,
      );

    case "allset":
      return cardResponse(
        <Frame badge={{ text: "All set", tone: "emerald" }} moxie>
          <Headline size={68} max={760}>You&apos;re all set</Headline>
          <Sub max={720}>Your first matching jobs are on their way. New ones arrive the moment they&apos;re posted.</Sub>
        </Frame>,
      );

    case "plan": {
      const plan = planOf(q.get("plan"));
      const until = dateOf(q.get("until"));
      return cardResponse(
        <Frame moxie>
          {/* eslint-disable-next-line @next/next/no-img-element -- next/og */}
          <img src={ICONS.crown()} width={64} height={64} alt="" />
          <Headline size={70} max={760}>{`You're on ${PLAN_NAME[plan]}`}</Headline>
          {until && <Sub>{`Active until ${until}`}</Sub>}
          <Perks items={["Every match, no daily limit", "NGO, UN, embassy and jobs abroad"]} />
        </Frame>,
      );
    }

    case "renew": {
      const plan = planOf(q.get("plan"));
      const until = dateOf(q.get("until"));
      const lapsed = q.get("lapsed") === "1";
      return cardResponse(
        <Frame badge={{ text: lapsed ? "Ended" : "Ending soon" }} footer={{ note: "New time is added to what you have left", cta: `Renew ${PLAN_NAME[plan]}` }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- next/og */}
          <img src={ICONS.clock()} width={56} height={56} alt="" />
          <Headline size={64} max={900}>{lapsed ? `Your ${PLAN_NAME[plan]} has ended` : `Your ${PLAN_NAME[plan]} ends ${until ? `on ${until}` : "soon"}`}</Headline>
          <Sub>{lapsed ? "NGO, embassy and international jobs and unlimited alerts are paused until you renew." : "Renew to keep every alert and NGO, embassy and international job coming."}</Sub>
        </Frame>,
      );
    }

    // The failed-payment message: why it didn't go through, and the wallet prompt to approve next time.
    case "retry": {
      const reason = (PAY_FAIL_REASONS as readonly string[]).includes(q.get("r") ?? "") ? (q.get("r") as PayFailReason) : "other";
      const retry = parseRetry(q.get("p"));
      const what = retry ? (retry.kind === "pack" ? `${CV_PACK_CONTENTS[retry.pack].name} CV pack` : `${PLAN_NAME[retry.plan]} · ${retry.period === "quarter" ? "3 months" : "1 month"}`) : null;
      const amount = int(q.get("a"), 1, 100_000, 0);
      const wallet = walletName(q.get("w"));
      const head = RETRY_HEADLINE[reason];
      return cardResponse(
        <Frame badge={{ text: "Payment not finished" }} footer={{ note: "No money was taken", cta: "Try again" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <Headline size={head.length > 30 ? 56 : 62} max={560}>
                {head}
              </Headline>
              <Sub max={540}>{RETRY_SUB[reason](wallet === "your wallet" ? "your wallet" : wallet)}</Sub>
            </div>
            <PayPrompt wallet={wallet === "your wallet" ? "Your wallet" : wallet} what={what} amount={amount} />
          </div>
        </Frame>,
      );
    }

    // "Share Gursha Jobs" pictures (jobs, improve, international); general and create reuse welcome and cv.
    case "jobs":
      return cardResponse(
        <Frame footer={{ note: "Free on Telegram", cta: "Find jobs for me" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <Headline size={58} max={560}>Jobs that fit you, sent the moment they&apos;re posted</Headline>
              <Sub max={540}>From Ethiopia&apos;s job channels and websites, all in one place.</Sub>
            </div>
            <SampleAlert />
          </div>
        </Frame>,
      );

    case "create":
      return cardResponse(
        <Frame footer={{ note: "Your first CV is free", cta: "Make my CV" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <Headline size={62} max={600}>Make a strong CV in minutes</Headline>
              <Sub max={580}>Tell us about your work in plain words, in English or Amharic. We write it.</Sub>
            </div>
            <CvSheet stamp="Ready in minutes" />
          </div>
        </Frame>,
      );

    case "improve":
      return cardResponse(
        <Frame footer={{ note: "Then tailor it to any job in one tap", cta: "Improve my CV" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <Headline size={62} max={600}>Make your CV stand out</Headline>
              <Sub max={580}>Upload your CV and get a stronger version in minutes.</Sub>
            </div>
            <CvSheet stamp="Improved" />
          </div>
        </Frame>,
      );

    case "intl":
      return cardResponse(
        <Frame badge={{ text: "NGO & embassy jobs" }} footer={{ note: "Matched to you, the moment they're posted", cta: "See these jobs" }}>
          <Headline size={62} max={960}>NGO, UN, embassy and international jobs</Headline>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 14, marginTop: 34, maxWidth: 1000 }}>
            {["NGOs", "UN agencies", "Embassies", "International companies", "Jobs abroad"].map((c) => (
              <Chip key={c}>{c}</Chip>
            ))}
          </div>
        </Frame>,
      );

    // BotFather: the picture above the description, before /start (640×360).
    case "intro":
      return cardResponse(
        <div
          style={{
            position: "relative",
            width: "100%",
            height: "100%",
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            padding: "0 80px",
            background: `radial-gradient(85% 90% at 0% 0%, ${ACCENT_SOFT} 0%, #fdfdfd 65%)`,
            fontFamily: "Geist",
            color: INK,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- next/og */}
            <img src={LOGO_URI} width={64} height={64} alt="" />
            <div style={{ display: "flex", fontSize: 40, fontWeight: 700 }}>{APP_NAME}</div>
          </div>
          <div style={{ display: "flex", marginTop: 34, fontSize: 76, fontWeight: 700, lineHeight: 1.06, letterSpacing: -2, maxWidth: 760 }}>
            Jobs that fit you, the moment they&apos;re posted
          </div>
          <div style={{ display: "flex", marginTop: 26, fontSize: 34, color: HINT, maxWidth: 720 }}>Plus a CV made for every job you apply to.</div>
          {/* eslint-disable-next-line @next/next/no-img-element -- next/og */}
          <img src={MOXIE_URI} width={420} height={420} alt="" style={{ position: "absolute", right: 40, bottom: 40 }} />
        </div>,
        { size: { width: 1280, height: 720 }, out: { width: 640, height: 360 } },
      );

    // The bot's profile photo (Telegram shows it as a circle).
    case "avatar":
      return cardResponse(
        <div
          style={{
            width: "100%",
            height: "100%",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            background: `radial-gradient(circle at 50% 45%, #ffffff 0%, ${ACCENT_SOFT} 70%)`,
            fontFamily: "Geist",
          }}
        >
          {/* Shown as a circle: the name big on top, then "with Moxie" small with Moxie herself at its right, bottom right of the name. */}
          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", marginTop: -10 }}>
            <div style={{ display: "flex", fontSize: 92, fontWeight: 700, lineHeight: 1, letterSpacing: -3 }}>
              <div style={{ display: "flex", color: INK }}>Gursha</div>
              <div style={{ display: "flex", color: ACCENT, marginLeft: 22 }}>Jobs</div>
            </div>
            <div style={{ display: "flex", alignItems: "center", marginTop: 4 }}>
              <div style={{ display: "flex", fontSize: 40, fontWeight: 400, color: HINT }}>with Moxie</div>
              {/* eslint-disable-next-line @next/next/no-img-element -- next/og */}
              <img src={MOXIE_URI} width={110} height={110} alt="" style={{ marginLeft: 6 }} />
            </div>
          </div>
        </div>,
        { size: { width: 640, height: 640 }, png: true },
      );
  }
  return new Response("Not found", { status: 404 });
}

/** HMAC of the hiring card's values; the worker signs them the same way (`delivery/sender.ts`). */
function validSignature(value: string, sig: string | null): boolean {
  const secret = process.env.CARD_SIGNING_SECRET;
  if (!secret || !sig) return false;
  const want = createHmac("sha256", secret).update(value).digest("hex").slice(0, 32);
  return sig.length === want.length && timingSafeEqual(Buffer.from(sig), Buffer.from(want));
}

function factsOf(job: PublicJobDto): string[] {
  return [job.location, job.deadline && !job.closed ? `Apply by ${shortDate(job.deadline)}` : null].filter((x): x is string => !!x);
}

/** Content width inside the frame (1200 minus 64px padding each side). */
const CONTENT_W = 1072;

/**
 * The largest size from `sizes` at which `text` fits in `maxLines` lines across the content width.
 * Geist bold averages ~0.56em a character; wrapping loses a little, hence 0.92 of the width.
 */
function fitSize(text: string, sizes: number[], maxLines: (size: number) => number): number {
  for (const size of sizes) {
    const perLine = Math.floor((CONTENT_W * 0.92) / (size * 0.56));
    if (Math.ceil(text.length / perLine) <= maxLines(size)) return size;
  }
  return sizes[sizes.length - 1];
}

const clip = (t: string, max: number) => (t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t);

/**
 * The headline is who is hiring, big across the full width ("An NGO is hiring", "UNICEF is hiring"; the
 * employer in orange), then the job title under it, then place and deadline.
 */
function Hiring({ who, title, facts }: { who: string; title: string; facts: string[] }) {
  const name = clip(who, 60);
  // One line when it fits big; two lines only at 80 and below, so the title and facts still fit under it.
  const head = fitSize(`${name} is hiring`, [112, 104, 96, 80, 72, 64], (s) => (s > 80 ? 1 : 2));
  const shown = clip(title, 110);
  const sub = fitSize(shown, [46, 40, 36, 32], () => 2);
  const words = [...name.split(/\s+/).map((w) => ({ w, accent: true })), { w: "is", accent: false }, { w: "hiring", accent: false }];
  return (
    <div style={{ display: "flex", flexDirection: "column", width: CONTENT_W }}>
      <div style={{ display: "flex", flexWrap: "wrap", width: CONTENT_W, fontSize: head, fontWeight: 700, lineHeight: 1.04, letterSpacing: -2 }}>
        {words.map(({ w, accent }, i) => (
          <div key={i} style={{ display: "flex", color: accent ? ACCENT : INK, marginRight: i < words.length - 1 ? head * 0.26 : 0 }}>
            {w}
          </div>
        ))}
      </div>
      <div style={{ display: "flex", marginTop: 18, fontSize: sub, fontWeight: 600, lineHeight: 1.15, letterSpacing: -0.5, color: INK, width: CONTENT_W }}>{shown}</div>
      {facts.length > 0 && (
        <div style={{ display: "flex", gap: 14, marginTop: 24 }}>
          {facts.map((f) => (
            <Chip key={f}>{f}</Chip>
          ))}
        </div>
      )}
    </div>
  );
}


/** A CV sheet with a "tailored" stamp, for the CV card. */
function CvSheet({ stamp = "Made for this job" }: { stamp?: string }) {
  return (
    <div style={{ display: "flex", position: "relative", width: 300, height: 380, marginRight: 20 }}>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          width: 280,
          height: 370,
          padding: 26,
          borderRadius: 18,
          border: `2px solid ${LINE}`,
          background: "white",
          boxShadow: "0 24px 48px -24px rgba(15,17,21,0.35)",
          transform: "rotate(-3deg)",
        }}
      >
        <div style={{ display: "flex", width: 150, height: 18, borderRadius: 6, background: INK }} />
        <div style={{ display: "flex", width: 110, height: 12, borderRadius: 6, background: "#d1d5db", marginTop: 10 }} />
        {[200, 220, 180, 210, 160, 200, 140].map((w, i) => (
          <div key={i} style={{ display: "flex", width: w, height: 10, borderRadius: 5, background: i % 3 === 0 ? "#cbd5e1" : "#e5e7eb", marginTop: i % 3 === 0 ? 24 : 10 }} />
        ))}
      </div>
      <div
        style={{
          position: "absolute",
          right: -10,
          bottom: 30,
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "10px 16px",
          borderRadius: 999,
          background: EMERALD,
          color: "white",
          fontSize: 22,
          fontWeight: 700,
        }}
      >
        {stamp}
      </div>
    </div>
  );
}

/** One locked job row (the cap card). */
function LockedRow({ faded }: { faded?: boolean }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 16,
        width: 420,
        padding: "18px 22px",
        borderRadius: 18,
        border: `2px solid ${LINE}`,
        background: "white",
        opacity: faded ? 0.6 : 1,
      }}
    >
      <div style={{ display: "flex", width: 46, height: 46, borderRadius: 12, background: ACCENT_SOFT, alignItems: "center", justifyContent: "center" }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- next/og */}
        <img src={ICONS.bell()} width={24} height={24} alt="" />
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "flex", width: 230, height: 16, borderRadius: 6, background: "#d1d5db" }} />
        <div style={{ display: "flex", width: 150, height: 12, borderRadius: 6, background: "#e5e7eb" }} />
      </div>
    </div>
  );
}

const RETRY_HEADLINE: Record<PayFailReason, string> = {
  cancelled: "Your payment wasn't finished",
  pin: "The PIN didn't match",
  expired: "The payment prompt timed out",
  money: "There wasn't enough money",
  phone: "The number didn't match",
  other: "Your payment didn't go through",
};

const RETRY_SUB: Record<PayFailReason, (wallet: string) => string> = {
  cancelled: (w) => `Tap Try again, then approve the prompt with your ${w} PIN.`,
  pin: (w) => `Use the PIN you use to send money in ${w}.`,
  expired: () => "Tap Try again and approve the prompt within a minute.",
  money: (w) => `Top up ${w}, then tap Try again.`,
  phone: (w) => `Use the number registered with ${w}.`,
  other: () => "It takes a few seconds to try again.",
};

/** The wallet's approval prompt (the step people get stuck on): what, how much, the PIN, Approve. */
function PayPrompt({ wallet, what, amount }: { wallet: string; what: string | null; amount: number }) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        width: 400,
        padding: "26px 28px",
        borderRadius: 26,
        border: `2px solid ${LINE}`,
        background: "white",
        boxShadow: "0 24px 48px -24px rgba(15,17,21,0.3)",
        marginRight: 10,
      }}
    >
      <div style={{ display: "flex", fontSize: 22, fontWeight: 700, color: HINT }}>{wallet}</div>
      <div style={{ display: "flex", marginTop: 10, fontSize: 30, fontWeight: 700 }}>Approve payment</div>
      {what && <div style={{ display: "flex", marginTop: 6, fontSize: 24, color: HINT }}>{what}</div>}
      {amount > 0 && <div style={{ display: "flex", marginTop: 14, fontSize: 44, fontWeight: 700, letterSpacing: -1 }}>{`${amount} Br`}</div>}
      <div style={{ display: "flex", gap: 14, marginTop: 18 }}>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} style={{ display: "flex", width: 22, height: 22, borderRadius: 999, background: i < 2 ? INK : LINE }} />
        ))}
      </div>
      <div
        style={{
          display: "flex",
          justifyContent: "center",
          marginTop: 22,
          padding: "14px 0",
          borderRadius: 14,
          background: ACCENT,
          color: "white",
          fontSize: 26,
          fontWeight: 700,
        }}
      >
        Approve
      </div>
    </div>
  );
}

/** A sample alert (the setup card): what they'll get. */
function SampleAlert() {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        width: 440,
        padding: "26px 28px",
        borderRadius: 22,
        border: `2px solid ${LINE}`,
        background: "white",
        boxShadow: "0 24px 48px -24px rgba(15,17,21,0.3)",
      }}
    >
      <div style={{ display: "flex", alignSelf: "flex-start", padding: "6px 14px", borderRadius: 999, background: EMERALD_SOFT, color: EMERALD, fontSize: 20, fontWeight: 700 }}>
        Matches you
      </div>
      <div style={{ display: "flex", marginTop: 14, fontSize: 32, fontWeight: 700 }}>Senior Accountant</div>
      <div style={{ display: "flex", marginTop: 6, fontSize: 24, color: HINT }}>Addis Ababa · Full-time</div>
      <div style={{ display: "flex", marginTop: 16, fontSize: 22, color: ACCENT }}>Posted 2 minutes ago</div>
    </div>
  );
}
