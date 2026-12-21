import { renderEmail } from "@/lib/render-email";

// Neither email names a doctor, a visit or anything clinical.

export function deletionScheduledEmail(deleteOn: string, settingsUrl: string) {
  return renderEmail({
    subject: "Your MedEase account is scheduled for deletion",
    preview: "You can cancel this until the deletion date.",
    heading: "Account deletion scheduled",
    paragraphs: [
      "Hi there,",
      `We'll delete your MedEase account on ${deleteOn}. Until then you can sign in and cancel this in Settings.`,
      "After that your profile, contact details, uploaded documents and messages are removed and you won't be able to sign in. Records of care you received are kept for the period the law requires, without your sign-in details.",
    ],
    action: { label: "Open settings", url: settingsUrl },
    footnote:
      "If you didn't ask for this, sign in, cancel the deletion and change your password.",
  });
}

export function accountDeletedEmail() {
  return renderEmail({
    subject: "Your MedEase account has been deleted",
    preview: "Your sign-in and personal details are removed.",
    heading: "Account deleted",
    paragraphs: [
      "Hi there,",
      "Your MedEase account has been deleted as you asked. You can no longer sign in with it, and this is the last email we'll send to this address.",
      "Records of care you received are kept for the period the law requires, without your sign-in details.",
    ],
  });
}
