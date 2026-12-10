import { PhoneIcon, SirenIcon } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";

// AI-02. Fixed wording, never the model's: shown when the server's check or
// the model's flagEmergency tool says this may be an emergency.
export function ChatEmergencyBanner() {
  return (
    <div
      role="alert"
      className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm"
    >
      <p className="flex items-center gap-2 font-semibold text-destructive">
        <SirenIcon className="size-4 shrink-0" aria-hidden />
        This may be an emergency
      </p>
      <p className="mt-1 text-foreground">
        Get help now. Don&apos;t wait for a reply here.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <EmergencyCall number="1122" label="Rescue 1122" />
        <EmergencyCall number="115" label="Edhi 115" />
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Or go to the nearest hospital emergency department.
      </p>
    </div>
  );
}

function EmergencyCall({ number, label }: { number: string; label: string }) {
  return (
    <a
      href={`tel:${number}`}
      className={buttonVariants({
        className:
          "gap-2 bg-destructive font-semibold text-primary-foreground hover:bg-destructive/90",
      })}
    >
      <PhoneIcon className="size-4" aria-hidden />
      Call {label}
    </a>
  );
}
