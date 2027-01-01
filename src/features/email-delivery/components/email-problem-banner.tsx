import { MailWarningIcon } from "lucide-react";

import { Container } from "@/components/layout/container";
import { IconTile } from "@/components/shared/icon-tile";
import { ResumeEmailsButton } from "@/features/email-delivery/components/resume-emails-button";
import {
  emailProblemText,
  type EmailProblem,
} from "@/features/email-delivery/lib/email-problem";

type EmailProblemBannerProps = {
  problem: EmailProblem;
  email: string;
};

// On every signed-in page, because the person can't be told by email.
export function EmailProblemBanner({
  problem,
  email,
}: EmailProblemBannerProps) {
  const { title, description } = emailProblemText[problem];

  return (
    <Container className="pt-4">
      <section
        aria-label="Email problem"
        className="flex flex-col gap-4 rounded-2xl border bg-card p-4 sm:flex-row sm:items-center"
      >
        <IconTile icon={MailWarningIcon} tone="warning" />
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="mt-1 text-sm break-words text-muted-foreground">
            {description(email)}
          </p>
        </div>
        <ResumeEmailsButton />
      </section>
    </Container>
  );
}
