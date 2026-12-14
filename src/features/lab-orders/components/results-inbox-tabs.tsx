import { LinkTabs } from "@/components/shared/link-tabs";
import { doctorRoutes } from "@/config/routes";

type ResultsInboxTabsProps = {
  reviewed: boolean;
  // Reports still to review.
  toReview: number;
};

// The inbox's two lists: still to review, and reviewed.
export function ResultsInboxTabs({
  reviewed,
  toReview,
}: ResultsInboxTabsProps) {
  return (
    <LinkTabs
      label="Lab results"
      tabs={[
        {
          label: "To review",
          href: doctorRoutes.labResults,
          current: !reviewed,
          count: toReview,
        },
        {
          label: "Reviewed",
          href: `${doctorRoutes.labResults}?view=reviewed`,
          current: reviewed,
        },
      ]}
    />
  );
}
