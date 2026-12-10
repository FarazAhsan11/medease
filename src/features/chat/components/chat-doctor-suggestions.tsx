import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";
import { patientRoutes } from "@/config/routes";
import { DoctorCard } from "@/features/doctors/components/doctor-card";

import type { SuggestedDoctor } from "../lib/assistant-tools";

type ChatDoctorSuggestionsProps = {
  specialty: string;
  doctors: SuggestedDoctor[];
};

// AI-01. Real, bookable doctors from the directory, not the model's words.
export function ChatDoctorSuggestions({
  specialty,
  doctors,
}: ChatDoctorSuggestionsProps) {
  const allHref = `${patientRoutes.findDoctor}?${new URLSearchParams({ specialty })}`;

  return (
    <section aria-label={`${specialty} doctors`} className="grid gap-3">
      {doctors.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {doctors.map((doctor) => (
            <DoctorCard key={doctor.id} doctor={doctor} />
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          No {specialty} is listed on MedEase yet.
        </p>
      )}
      <Link
        href={allHref}
        className={buttonVariants({
          variant: "outline",
          size: "sm",
          className: "w-fit",
        })}
      >
        See all {specialty} doctors
      </Link>
    </section>
  );
}
