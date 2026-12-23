import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import { APP_NAME, BOT_URL } from "@/lib/config";
import { routeForStartParam } from "@/lib/telegram";

export const metadata: Metadata = { title: "Payment", robots: { index: false, follow: false } };

/**
 * Where Chapa's payment page ("Bank or card") sends the browser when they're done. It opens in Telegram's
 * browser over the Mini App, which is still waiting and confirms the payment with Chapa by itself, so this
 * page only sends them back, to the screen they paid from (`back`, a startapp value). No session here and nothing is decided here.
 */
export default async function PaymentDonePage({ searchParams }: { searchParams: Promise<{ back?: string | string[] }> }) {
  const { back } = await searchParams;
  const to = typeof back === "string" && routeForStartParam(back) ? back : "plans";
  return (
    <main className="bg-grid-pattern flex min-h-dvh items-center justify-center px-5">
      <div className="w-full max-w-sm rounded-2xl border border-separator bg-surface p-6 text-center shadow-[0_18px_44px_-26px_rgba(15,17,21,0.35)]">
        <h1 className="text-xl font-bold tracking-tight">You&apos;re done here</h1>
        <p className="mt-2 text-[15px] text-hint">
          Close this page to go back to {APP_NAME}. If the payment went through, it shows there in a few seconds and the bot sends you a message.
        </p>
        <a
          href={`${BOT_URL}?startapp=${to}`}
          className="mt-6 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-ink px-5 text-[15px] font-semibold text-white"
        >
          <ArrowLeft className="size-4" />
          Back to {APP_NAME}
        </a>
      </div>
    </main>
  );
}
