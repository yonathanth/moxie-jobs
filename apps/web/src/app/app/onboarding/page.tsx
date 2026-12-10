"use client";

import { ArrowRight, CheckCircle2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { ScreenSkeleton } from "@/components/skeletons";
import type { Preferences } from "@ethio/shared";
import { useSavePreferences, useTaxonomy } from "@/components/miniapp/hooks";
import { prefetchMainTabs } from "@/components/miniapp/Prefetch";
import { useSession } from "@/components/miniapp/session";
import { MoxieLoader } from "@/components/moxie";
import { markWelcomeUpsell } from "@/components/UpgradeNudges";
import { Portal } from "@/components/Portal";
import { PreferenceSections } from "@/components/preferences/PreferenceSections";
import { EMPTY_PREFERENCES } from "@/components/preferences/state";
import { Button, CenteredMessage, ErrorText, IconTile, PageHeader, Screen, StickyFooter } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { haptic } from "@/lib/telegram";
import { AlertsPrompt, useMessagingStatus } from "@/components/miniapp/AlertsGate";

/**
 * First run: one step, the kinds of jobs they want. Everything else (degree, experience, city,
 * salary) is optional and lives in Profile → Matching on.
 */
export default function OnboardingPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const { me, token } = useSession();
  const taxonomy = useTaxonomy();
  const save = useSavePreferences();
  const [prefs, setPrefs] = useState<Preferences>(EMPTY_PREFERENCES);
  const [done, setDone] = useState(false);
  const [asking, setAsking] = useState(false);
  const [leaving, setLeaving] = useState(false);
  // Set while this page saves: the save marks them onboarded a tick before `done` is set, and the
  // "already set up" redirect below must not fire in between (it started a slow navigation to
  // /app/preferences that raced "Continue to jobs").
  const finishing = useRef(false);
  const messaging = useMessagingStatus();

  // Already set up (e.g. reopened an old link): go to the editor instead.
  useEffect(() => {
    if (me.onboarded && !done && !finishing.current) router.replace("/app/preferences");
  }, [me.onboarded, done, router]);

  // The feed is where they go next: load its route now so Continue doesn't wait on the server.
  useEffect(() => {
    router.prefetch("/app/jobs");
  }, [router]);

  /**
   * Moxie covers the screen while the feed's first page loads (at most a few seconds), then the feed
   * opens already filled. She stays until this page unmounts, so nothing flashes in between.
   */
  const goToJobs = async () => {
    if (leaving) return;
    setLeaving(true);
    markWelcomeUpsell(me.welcomePaywall?.enabled ?? false);
    const started = Date.now();
    await Promise.race([prefetchMainTabs(qc, token).catch(() => undefined), sleep(MAX_READY_WAIT_MS)]);
    const left = MIN_MOXIE_MS - (Date.now() - started);
    if (left > 0) await sleep(left);
    router.replace("/app/jobs");
  };

  if (taxonomy.isPending) return <ScreenSkeleton variant="form" />;
  if (taxonomy.isError) {
    return (
      <CenteredMessage title="Couldn't load" body={taxonomy.error.message}>
        <Button onClick={() => void taxonomy.refetch()}>Try again</Button>
      </CenteredMessage>
    );
  }

  const picked = prefs.professionIds.length + prefs.functionIds.length;
  const save_ = () => {
    finishing.current = true;
    save.mutate(prefs, {
      onSuccess: () => {
        haptic.success();
        setDone(true);
      },
      onError: () => {
        finishing.current = false;
        haptic.error();
      },
    });
  };
  // Opened from a link without starting the bot: alerts can't reach them until they allow messages, so that
  // comes first (and the first jobs, sent right after saving, then arrive).
  const finish = () => {
    if (messaging.status === "needed") return setAsking(true);
    save_();
  };

  return (
    <Screen>
      <PageHeader eyebrow="Welcome" title="What kind of jobs do you want?" />

      <PreferenceSections
        group="work"
        bare
        value={prefs}
        onChange={(patch) => setPrefs((p) => ({ ...p, ...patch }))}
        taxonomy={taxonomy.data}
        limits={me.limits}
      />

      {!done && (
        <StickyFooter>
          {save.error && (
            <ErrorText>
              {save.error instanceof ApiError && save.error.issues.length ? save.error.issues.map((i) => i.message).join(". ") : save.error.message}
            </ErrorText>
          )}
          <Button onClick={finish} disabled={picked === 0} loading={save.isPending || (picked > 0 && messaging.status === "checking")}>
            {picked === 0 ? "Pick at least one" : "Start getting jobs"}
          </Button>
        </StickyFooter>
      )}

      {asking && (
        <AlertsPrompt
          onAllowed={() => {
            messaging.markAllowed();
            setAsking(false);
            save_();
          }}
        />
      )}

      {done && !leaving && <AllSet onContinue={() => void goToJobs()} />}
      {leaving && (
        <MoxieLoader
          animation="loading"
          crowned={me.plan !== "free"}
          messages={["Getting your jobs ready…", "Matching jobs to you…", "Almost there…"]}
        />
      )}
    </Screen>
  );
}

/** Moxie stays at least this long, so she registers instead of flickering. */
const MIN_MOXIE_MS = 1500;
/** Never hold them longer than this: past it the feed opens and finishes loading itself. */
const MAX_READY_WAIT_MS = 6000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function AllSet({ onContinue }: { onContinue: () => void }) {
  return (
    <Portal>
      <div className="fixed inset-0 z-50 flex items-center justify-center px-6" role="dialog" aria-modal="true" aria-labelledby="all-set-title">
        <div className="absolute inset-0 bg-black/40 animate-[fade-in_0.2s_ease-out]" />
        <div className="relative w-full max-w-sm rounded-3xl bg-surface p-6 text-center shadow-[0_20px_60px_-20px_rgba(15,17,21,0.4)] animate-[sheet-up_0.24s_ease-out]">
          <div className="flex justify-center">
            <IconTile tone="emerald">
              <CheckCircle2 className="size-5" />
            </IconTile>
          </div>
          <h2 id="all-set-title" className="mt-4 text-[22px] font-bold leading-tight tracking-tight">
            You&apos;re all set
          </h2>
          <p className="mt-2 text-[15px] text-hint">
            We&apos;re finding jobs that match you now and will send them to your chat, then every new one the moment it&apos;s posted. Add more details anytime in Profile → Matching on.
          </p>
          <div className="mt-6">
            <Button onClick={onContinue}>
              Continue to jobs
              <ArrowRight className="size-4" />
            </Button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
