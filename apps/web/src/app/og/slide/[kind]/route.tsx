import { createHmac, timingSafeEqual } from "node:crypto";
import { parseDailySlide, type DailySlide } from "@ethio/shared";
import { SERVER_API_URL } from "@/lib/publicJob";
import { ACCENT, ACCENT_SOFT, ACCENT_STRONG, HINT, INK, LINE, cardResponse } from "@/lib/og/kit";
import { LUCIDE_PATHS } from "@/lib/og/lucide-paths";

/**
 * The daily TikTok slides (vertical 1080×1920), sent to admins by the worker (`content/daily-picks.ts`), one job each:
 *
 *   /og/slide/job?p=<data>&sig=<hmac>
 *
 * The set's background photo (Admin → Settings, from the API), the job title and one point (the pay, or who is
 * hiring) in large type, then the job as its card looks in the app. The data is signed by the worker
 * (CARD_SIGNING_SECRET) because it can name the employer of an NGO job, and so the route prints only what we send.
 * Never how to apply.
 */

const SIZE = { width: 1080, height: 1920 };
const FONT = "Geist, Noto Sans Ethiopic";
const DAY = 24 * 3_600_000;

export async function GET(req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  const q = new URL(req.url).searchParams;
  const p = q.get("p");
  if (kind !== "job" || !p || p.length > 4000 || !validSignature(p, q.get("sig"))) return new Response("Not found", { status: 404 });
  const slide = parseDailySlide(p);
  if (!slide) return new Response("Not found", { status: 404 });
  const background = await backgroundUri(slide.g);

  return cardResponse(
    <div style={{ position: "relative", width: "100%", height: "100%", display: "flex", flexDirection: "column", fontFamily: FONT, color: "white", background: "linear-gradient(170deg, #1f3a5f 0%, #2b2f36 55%, #1d1f22 100%)" }}>
      {background && (
        // eslint-disable-next-line @next/next/no-img-element -- next/og
        <img src={background} width={1080} height={1920} alt="" style={{ position: "absolute", top: 0, left: 0, width: 1080, height: 1920, objectFit: "cover" }} />
      )}
      {/* Darker at the top so the title reads on any photo. */}
      <div style={{ position: "absolute", top: 0, left: 0, width: 1080, height: 1920, display: "flex", background: "linear-gradient(180deg, rgba(0,0,0,0.55) 0%, rgba(0,0,0,0.25) 45%, rgba(0,0,0,0.35) 100%)" }} />
      {/* Centred, clear of TikTok's top bar and bottom caption. */}
      <div style={{ position: "relative", display: "flex", flexDirection: "column", justifyContent: "center", padding: "180px 80px 300px", flex: 1 }}>
        <div style={{ display: "flex", fontSize: headline(slide.title).length > 40 ? 78 : 92, fontWeight: 700, lineHeight: 1.08, letterSpacing: -2, maxWidth: 920, textShadow: "0 4px 24px rgba(0,0,0,0.35)" }}>
          {headline(slide.title)}
        </div>
        {slide.point && (
          <div style={{ display: "flex", marginTop: 40 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 16, padding: "18px 34px", borderRadius: 999, background: ACCENT, color: "white", fontSize: 50, fontWeight: 700, maxWidth: 920 }}>
              {slide.point}
            </div>
          </div>
        )}
        <div style={{ display: "flex", marginTop: 90 }}>
          <JobCard s={slide} />
        </div>
      </div>
    </div>,
    { size: SIZE, quality: 95 },
  );
}

/** The set's uploaded photo as a data URI; null = none (the plain gradient). */
async function backgroundUri(group: string): Promise<string | null> {
  try {
    const res = await fetch(`${SERVER_API_URL}/public/slide-backgrounds/${group}`, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    return `data:image/jpeg;base64,${Buffer.from(await res.arrayBuffer()).toString("base64")}`;
  } catch {
    return null;
  }
}

/** HMAC of the slide data; the worker signs it the same way (`content/daily-picks.ts`). */
function validSignature(value: string, sig: string | null): boolean {
  const secret = process.env.CARD_SIGNING_SECRET;
  if (!secret || !sig) return false;
  const want = createHmac("sha256", secret).update(value).digest("hex").slice(0, 32);
  return sig.length === want.length && timingSafeEqual(Buffer.from(sig), Buffer.from(want));
}

/** A lucide icon as an image (next/og can't render lucide-react). */
function Icon({ name, size, color, stroke = 2 }: { name: string; size: number; color: string; stroke?: number }) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${LUCIDE_PATHS[name] ?? LUCIDE_PATHS.other}</svg>`;
  // eslint-disable-next-line @next/next/no-img-element -- next/og
  return <img src={`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`} width={size} height={size} alt="" />;
}

/** The big title: long ones lose their subtitle ("Project Coordinator – FGM, Child Marriage…" → "Project Coordinator"). */
function headline(title: string): string {
  if (title.length <= 48) return title;
  const head = title.split(/\s[–—-]\s|\s\(|:\s/)[0]!.trim();
  return clip(head.length >= 8 ? head : title, 60);
}

const clip = (t: string, max: number) => (t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t);

function daysLeftText(deadline: string | null): string | null {
  if (!deadline) return null;
  const days = Math.ceil((new Date(deadline).getTime() - Date.now()) / DAY);
  if (days < 0) return null;
  return days === 0 ? "Closes today" : days === 1 ? "1 day left" : `${days} days left`;
}

function postedAgo(iso: string): string {
  const mins = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "Yesterday" : `${days}d ago`;
}

/** The job card as it looks in the Mini App's job list (components/jobs/JobCard.tsx), at 2× size. */
function JobCard({ s }: { s: DailySlide }) {
  const who = [s.company, s.employer].filter(Boolean).join(" · ") || "Employer not stated";
  const fresh = Date.now() - new Date(s.posted).getTime() < DAY;
  const left = daysLeftText(s.deadline);
  const meta = { display: "flex", alignItems: "center", gap: 8, fontSize: 25, color: HINT } as const;
  return (
    <div style={{ display: "flex", flexDirection: "column", width: 920, borderRadius: 40, background: "white", color: INK, border: `2px solid ${LINE}`, boxShadow: "0 40px 80px -30px rgba(0,0,0,0.55)" }}>
      <div style={{ display: "flex", flexDirection: "column", padding: "38px 38px 30px" }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 26 }}>
          <div style={{ display: "flex", width: 84, height: 84, flexShrink: 0, alignItems: "center", justifyContent: "center", borderRadius: 22, border: `2px solid ${LINE}`, background: "#fafafa" }}>
            <Icon name={s.fn ?? "other"} size={38} color={ACCENT_STRONG} />
          </div>
          <div style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16 }}>
              <div style={{ display: "flex", flex: 1, fontSize: 34, fontWeight: 700, lineHeight: 1.25 }}>{clip(s.title, 70)}</div>
              {fresh && (
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0, padding: "6px 16px", borderRadius: 999, background: ACCENT_SOFT, color: ACCENT_STRONG, fontSize: 23, fontWeight: 700 }}>
                  <div style={{ display: "flex", width: 11, height: 11, borderRadius: 999, background: ACCENT }} />
                  New
                </div>
              )}
            </div>
            <div style={{ display: "flex", marginTop: 6, fontSize: 27, color: HINT }}>{clip(who, 46)}</div>
          </div>
        </div>
        {s.summary && <div style={{ display: "flex", marginTop: 22, fontSize: 27, lineHeight: 1.5, color: "#2a2d33" }}>{clip(s.summary, 118)}</div>}
        <div style={{ display: "flex", alignItems: "center", gap: 28, marginTop: 24 }}>
          {s.location && (
            <div style={meta}>
              <Icon name="mapPin" size={26} color={HINT} />
              {clip(s.location, 26)}
            </div>
          )}
          {left && (
            <div style={meta}>
              <Icon name="clock" size={26} color={HINT} />
              {left}
            </div>
          )}
          <div style={{ display: "flex", marginLeft: "auto", fontSize: 25, color: "#9ca3af" }}>{postedAgo(s.posted)}</div>
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 34, padding: "22px 38px 26px", borderTop: "2px solid #f0f1f3" }}>
        <div style={{ ...meta, fontSize: 28, fontWeight: 700, color: "#4b5058" }}>
          <Icon name="bookmark" size={30} color="#4b5058" />
          Save
        </div>
        <div style={{ ...meta, fontSize: 28, fontWeight: 700, color: "#4b5058" }}>
          <Icon name="share2" size={30} color="#4b5058" />
          Share
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 4, marginLeft: "auto", fontSize: 29, fontWeight: 700, color: ACCENT_STRONG }}>
          See details
          <Icon name="chevronRight" size={32} color={ACCENT_STRONG} />
        </div>
      </div>
    </div>
  );
}
