import { DAILY_PICKS_COPY, type DailyPickGroup, type PublicJobDto } from "@ethio/shared";
import { getPublicJob, shortDate } from "@/lib/publicJob";
import { ACCENT, ACCENT_SOFT, ACCENT_STRONG, EMERALD, EMERALD_SOFT, HINT, INK, LINE, LOGO_URI, MOXIE_URI, cardResponse } from "@/lib/og/kit";
import { APP_NAME, BOT_USERNAME } from "@/lib/config";

/**
 * The daily TikTok slideshow (vertical 1080×1920), sent to admins by the worker (`content/daily-picks.ts`):
 *
 *   /og/slide/cover?n=12&d=2026-12-10     /og/slide/intl?ids=<id>,<id>,<id>,<id>
 *   /og/slide/open?ids=…                  /og/slide/pay?ids=…              /og/slide/cta
 *
 * Inputs are job ids and numbers only (job data comes from the public job API, which already hides the employer,
 * salary and experience of NGO and international jobs); never how to apply. Amharic text from DAILY_PICKS_COPY.
 */

const SIZE = { width: 1080, height: 1920 };
const FONT = "Geist, Noto Sans Ethiopic";
const GROUPS: DailyPickGroup[] = ["intl", "open", "pay"];

export async function GET(req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  const q = new URL(req.url).searchParams;

  if (kind === "cover") {
    const n = Math.min(99, Math.max(0, Number(q.get("n")) || 0));
    const d = q.get("d");
    const date = d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T09:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Addis_Ababa" }) : null;
    return cardResponse(
      <Slide>
        <div style={{ display: "flex", flexDirection: "column", marginTop: 120 }}>
          {date && <div style={{ display: "flex", fontSize: 40, fontWeight: 700, color: ACCENT_STRONG }}>{date}</div>}
          <div style={{ display: "flex", marginTop: 24, fontSize: 132, fontWeight: 700, lineHeight: 1.15, letterSpacing: -2 }}>{DAILY_PICKS_COPY.coverTitle}</div>
          <div style={{ display: "flex", marginTop: 30, fontSize: 48, lineHeight: 1.35, color: HINT, maxWidth: 880 }}>{DAILY_PICKS_COPY.coverSub}</div>
          {n > 0 && (
            <div style={{ display: "flex", alignItems: "baseline", gap: 18, marginTop: 60 }}>
              <div style={{ display: "flex", fontSize: 150, fontWeight: 700, color: ACCENT, letterSpacing: -4 }}>{String(n)}</div>
              <div style={{ display: "flex", fontSize: 52, fontWeight: 700 }}>ስራዎች</div>
            </div>
          )}
          <div style={{ display: "flex", flexDirection: "column", gap: 18, marginTop: 50 }}>
            {GROUPS.map((g, i) => (
              <div key={g} style={{ display: "flex", alignItems: "center", gap: 20 }}>
                <div style={{ display: "flex", width: 56, height: 56, borderRadius: 999, background: ACCENT_SOFT, color: ACCENT_STRONG, fontSize: 30, fontWeight: 700, alignItems: "center", justifyContent: "center" }}>
                  {String(i + 1)}
                </div>
                <div style={{ display: "flex", fontSize: 44, fontWeight: 700 }}>{DAILY_PICKS_COPY.groups[g].title}</div>
              </div>
            ))}
          </div>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- next/og */}
        <img src={MOXIE_URI} width={360} height={360} alt="" style={{ position: "absolute", right: 40, bottom: 130 }} />
      </Slide>,
      { size: SIZE },
    );
  }

  if (kind === "cta") {
    return cardResponse(
      <Slide>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", marginTop: 200 }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- next/og */}
          <img src={MOXIE_URI} width={420} height={420} alt="" />
          <div style={{ display: "flex", marginTop: 40, fontSize: 92, fontWeight: 700, lineHeight: 1.2, letterSpacing: -1, maxWidth: 940, textAlign: "center", justifyContent: "center" }}>
            {DAILY_PICKS_COPY.ctaTitle}
          </div>
          <div style={{ display: "flex", marginTop: 34, fontSize: 46, lineHeight: 1.35, color: HINT, maxWidth: 900, textAlign: "center", justifyContent: "center" }}>
            {DAILY_PICKS_COPY.ctaSub}
          </div>
          <div style={{ display: "flex", marginTop: 70, padding: "34px 70px", borderRadius: 32, background: INK, color: "white", fontSize: 56, fontWeight: 700 }}>
            {DAILY_PICKS_COPY.ctaButton}
          </div>
          <div style={{ display: "flex", marginTop: 40, fontSize: 52, fontWeight: 700, color: ACCENT_STRONG }}>{`@${BOT_USERNAME}`}</div>
        </div>
      </Slide>,
      { size: SIZE },
    );
  }

  if ((GROUPS as string[]).includes(kind)) {
    const group = kind as DailyPickGroup;
    const ids = (q.get("ids") ?? "").split(",").filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 4);
    const jobs = (await Promise.all(ids.map((id) => getPublicJob(id)))).filter((j): j is PublicJobDto => !!j);
    if (!jobs.length) return new Response("Not found", { status: 404 });
    const copy = DAILY_PICKS_COPY.groups[group];
    return cardResponse(
      <Slide>
        <div style={{ display: "flex", flexDirection: "column", flex: 1, justifyContent: "center", paddingBottom: 40 }}>
          <div style={{ display: "flex", fontSize: 76, fontWeight: 700, lineHeight: 1.2, letterSpacing: -1 }}>{copy.title}</div>
          <div style={{ display: "flex", marginTop: 16, fontSize: 38, lineHeight: 1.35, color: HINT, maxWidth: 940 }}>{copy.sub}</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 26, marginTop: 50 }}>
            {jobs.map((j) => (
              <JobBox key={j.id} job={j} group={group} />
            ))}
          </div>
        </div>
      </Slide>,
      { size: SIZE },
    );
  }

  return new Response("Not found", { status: 404 });
}

/** Frame of every slide: logo and name on top, the bot at the bottom. */
function Slide({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: "90px 76px 80px",
        background: `radial-gradient(110% 60% at 0% 0%, ${ACCENT_SOFT} 0%, #fdfdfd 60%)`,
        fontFamily: FONT,
        color: INK,
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- next/og */}
          <img src={LOGO_URI} width={78} height={78} alt="" />
          <div style={{ display: "flex", fontSize: 44, fontWeight: 700 }}>{APP_NAME}</div>
        </div>
        {children}
      </div>
      <div style={{ display: "flex", justifyContent: "center", fontSize: 36, color: HINT }}>{`Telegram · @${BOT_USERNAME}`}</div>
    </div>
  );
}

const clip = (t: string, max: number) => (t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t);

/** One job: title, who's hiring, then place · deadline (and the pay on the high-pay slide). Never how to apply. */
function JobBox({ job, group }: { job: PublicJobDto; group: DailyPickGroup }) {
  const who = job.company ?? job.hirer;
  const facts = [job.location, job.deadline && !job.closed ? `${DAILY_PICKS_COPY.deadline}: ${shortDate(job.deadline)}` : null].filter((x): x is string => !!x);
  const extra = group === "open" ? job.experience : null;
  return (
    <div style={{ display: "flex", flexDirection: "column", padding: "30px 36px", borderRadius: 30, border: `3px solid ${LINE}`, background: "white" }}>
      <div style={{ display: "flex", fontSize: 46, fontWeight: 700, lineHeight: 1.2, letterSpacing: -0.5 }}>{clip(job.title, 70)}</div>
      <div style={{ display: "flex", marginTop: 10, fontSize: 34, color: group === "intl" ? ACCENT_STRONG : HINT, fontWeight: group === "intl" ? 700 : 400 }}>
        {clip(who, 48)}
      </div>
      {group === "pay" && job.salary && (
        <div style={{ display: "flex", marginTop: 16, fontSize: 44, fontWeight: 700, color: EMERALD }}>{`${DAILY_PICKS_COPY.salary}: ${clip(job.salary, 40)}`}</div>
      )}
      {(facts.length > 0 || extra) && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 18 }}>
          {extra && <Pill tone="emerald">{clip(extra, 30)}</Pill>}
          {facts.map((f) => (
            <Pill key={f}>{f}</Pill>
          ))}
        </div>
      )}
    </div>
  );
}

function Pill({ children, tone }: { children: React.ReactNode; tone?: "emerald" }) {
  return (
    <div
      style={{
        display: "flex",
        padding: "8px 20px",
        borderRadius: 999,
        fontSize: 30,
        background: tone === "emerald" ? EMERALD_SOFT : "#f4f5f7",
        color: tone === "emerald" ? EMERALD : INK,
      }}
    >
      {children}
    </div>
  );
}
