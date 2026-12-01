import { ScreenSkeleton } from "@/components/skeletons";

/** Shown the instant someone navigates to the feed, so a tap never looks like it did nothing while the route loads. */
export default function Loading() {
  return <ScreenSkeleton variant="jobs" />;
}
