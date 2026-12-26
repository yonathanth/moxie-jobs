import { createHmac, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseDailySlide, parseEndSlide, STARTER_PHOTOS, type DailySlide, type EndSlide } from "@ethio/shared";
import { SERVER_API_URL } from "@/lib/publicJob";
import { ACCENT, ACCENT_SOFT, ACCENT_STRONG, HINT, INK, LINE, cardResponse } from "@/lib/og/kit";
import { LUCIDE_PATHS } from "@/lib/og/lucide-paths";

/**
 * The daily TikTok slides (vertical 1080×1920), sent to admins by the worker (`content/daily-picks.ts`):
 *
 *   /og/slide/cover?p=<data>&sig=<hmac>     the opening: the day's highest salary, or a title
 *   /og/slide/job?p=<data>&sig=<hmac>       one job each
 *   /og/slide/closing?p=<data>&sig=<hmac>   how to find the bot
 *
 * Cover and closing: a photo from the bank under a black layer, Menbere type, in the owner's approved design (sizes and
 * positions are fixed; the texts are edited in Admin → TikTok slides).
 * Job: the set's background photo (Admin → TikTok slides, from the API), the job title and one point (the pay, or who is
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
  if (!p || p.length > 4000 || !validSignature(p, q.get("sig"))) return new Response("Not found", { status: 404 });
  if (kind === "cover" || kind === "closing") {
    const end = parseEndSlide(p);
    if (end?.k !== kind) return new Response("Not found", { status: 404 });
    return cardResponse(<End s={end} photo={await photoUri(end.photo)} />, { size: SIZE, quality: 95, font: "menbere" });
  }
  if (kind !== "job") return new Response("Not found", { status: 404 });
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

/** A bank photo as a data URI: a starter one from disk, an upload from the API. Throws when it can't be read, so no post goes out without its photo. */
async function photoUri(id: string | null): Promise<string | null> {
  if (!id) return null;
  if (STARTER_PHOTOS.some((p) => p.id === id)) {
    return `data:image/jpeg;base64,${(await readFile(join(process.cwd(), "public/slides", `${id}.jpg`))).toString("base64")}`;
  }
  const res = await fetch(`${SERVER_API_URL}/public/slide-photos/${encodeURIComponent(id)}`, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`slide photo ${id}: ${res.status}`);
  return `data:image/jpeg;base64,${Buffer.from(await res.arrayBuffer()).toString("base64")}`;
}

const ORANGE = "#ff7a1a";
const LEFT = 80;

/** One line of text with its baseline at `y`. Menbere's baseline sits `BASE` of the size below the top of a 1.0 line. */
function Line({ y, size, weight = 700, color = "white", right, children }: { y: number; size: number; weight?: 400 | 700; color?: string; right?: number; children: React.ReactNode }) {
  return (
    <div
      style={{
        position: "absolute",
        top: Math.round(y - size * BASE),
        ...(right === undefined ? { left: LEFT, width: 1000 } : { left: 0, width: 1080 - right, justifyContent: "flex-end" }),
        display: "flex",
        whiteSpace: "nowrap",
        fontSize: size,
        lineHeight: 1,
        fontWeight: weight,
        color,
        textShadow: "0 0 20px rgba(0,0,0,0.7)",
      }}
    >
      {children}
    </div>
  );
}
const BASE = 0.943;

/** Words set apart by the Latin face's space (as in the approved design); left to itself the renderer uses the wider Ethiopic one. */
function Words({ text }: { text: string }) {
  const words = text.split(/\s+/).filter(Boolean);
  return (
    <>
      {words.map((w, i) => (
        <div key={i} style={{ display: "flex", marginRight: i < words.length - 1 ? "0.26em" : 0 }}>
          {w}
        </div>
      ))}
    </>
  );
}

/** Shrinks a line an admin made longer than the design has room for. */
const fit = (size: number, lines: string[], max: number) => Math.round(size * Math.min(1, max / Math.max(1, ...lines.map((l) => l.length))));
const Brand = ({ prefix = "" }: { prefix?: string }) => (
  <>
    <Words text={`${prefix}Gursha`} />
    <div style={{ display: "flex", marginLeft: "0.26em", color: ORANGE }}>Jobs</div>
  </>
);

function End({ s, photo }: { s: EndSlide; photo: string | null }) {
  const lines = s.text.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 3);
  const full = { position: "absolute", top: 0, left: 0, width: 1080, height: 1920, display: "flex" } as const;
  return (
    <div style={{ position: "relative", width: "100%", height: "100%", display: "flex", fontFamily: "Menbere, Menbere Ethiopic", color: "white", background: "linear-gradient(170deg, #1f3a5f 0%, #2b2f36 55%, #1d1f22 100%)" }}>
      {photo && (
        // eslint-disable-next-line @next/next/no-img-element -- next/og
        <img src={photo} width={1080} height={1920} alt="" style={{ ...full, objectFit: "cover" }} />
      )}
      <div style={{ ...full, background: `rgba(0,0,0,${s.dark})` }} />
      <div style={{ ...full, background: "linear-gradient(180deg, rgba(0,0,0,0) 72%, rgba(0,0,0,0.22) 86%, rgba(0,0,0,0.59) 100%)" }} />
      {s.k === "cover" ? <Cover s={s} lines={lines} /> : <Closing s={s} lines={lines} />}
    </div>
  );
}

function Cover({ s, lines }: { s: Extract<EndSlide, { k: "cover" }>; lines: string[] }) {
  const swipe = (
    <>
      <Line y={1215} size={50} right={LEFT + 74}>ለማየት</Line>
      <svg width="56" height="44" viewBox="0 0 56 44" style={{ position: "absolute", left: 946, top: 1176 }}>
        <path d="M4 22H50M34 4L52 22L34 40" fill="none" stroke="white" strokeWidth="7" />
      </svg>
    </>
  );
  if (s.salary) {
    const amount = `${s.salary.toLocaleString("en-US")} ብር`;
    return (
      <>
        <Line y={560} size={fit(60, [lines.join(" ")], 27)}><Words text={lines.join(" ")} /></Line>
        <Line y={720} size={fit(140, [amount], 11)} color={ORANGE}><Words text={amount} /></Line>
        <Line y={810} size={60}>በወር</Line>
        <Line y={900} size={60}><Brand prefix="በ " /></Line>
        <Line y={985} size={42} weight={400}><Words text={s.date} /></Line>
        {swipe}
      </>
    );
  }
  const size = fit(86, lines, 20);
  const last = 600 + lines.length * 112;
  return (
    <>
      {lines.map((l, i) => (
        <Line key={i} y={600 + i * 112} size={size}><Words text={l} /></Line>
      ))}
      <Line y={last} size={86}><Brand prefix="በ " /></Line>
      <Line y={last + 95} size={42} weight={400}><Words text={s.date} /></Line>
      {swipe}
    </>
  );
}

function Closing({ s, lines }: { s: Extract<EndSlide, { k: "closing" }>; lines: string[] }) {
  const size = fit(52, lines, 28);
  return (
    <>
      {lines.map((l, i) => (
        <Line key={i} y={760 + (i - Math.max(0, lines.length - 2)) * 80} size={size}><Words text={l} /></Line>
      ))}
      <div style={{ position: "absolute", left: LEFT, top: 932, height: 96, display: "flex", alignItems: "center", padding: "0 48px", borderRadius: 48, background: ORANGE, fontSize: fit(36, [s.button], 38), fontWeight: 700, whiteSpace: "nowrap" }}>
        <Words text={s.button} />
      </div>
      <Line y={1830} size={30} color="#ebebeb"><Brand /></Line>
    </>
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
