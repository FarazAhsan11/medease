import type { Metadata } from "next";
import Link from "next/link";

import { PreviewNotice } from "@/components/shared/preview-notice";
import { DashboardPageHeader } from "@/components/shared/dashboard-page-header";
import { patientRoutes } from "@/config/routes";
import { PersonFilter } from "@/features/family/components/person-filter";
import { getPeople } from "@/features/family/data/people";
import { aboutPerson, findPerson } from "@/features/family/lib/people";
import { HealthTimeline } from "@/features/health-timeline/components/health-timeline";
import { getHealthTimeline } from "@/features/health-timeline/data/health-timeline";
import { parseTimelineType } from "@/features/health-timeline/lib/health-timeline";
import { MedicalSummaryCard } from "@/features/health-records/components/medical-summary-card";
import { VitalCard } from "@/features/health-records/components/vital-card";
import { vitals } from "@/features/health-records/data/health-records";
import { MedicalProfileCard } from "@/features/medical-profile/components/medical-profile-card";
import { getMedicalProfiles } from "@/features/medical-profile/data/medical-profiles";
import { DocumentsTable } from "@/features/patient-documents/components/documents-table";
import { getPatientDocuments } from "@/features/patient-documents/data/patient-documents";
import { getPatientProfile } from "@/features/settings/data/patient-profile";
import { requireRole } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "Health records",
};

export default async function PatientRecordsPage({
  searchParams,
}: PageProps<"/patient/records">) {
  const user = await requireRole("patient");
  const params = await searchParams;
  const type = parseTimelineType(params.type);
  // Not about one person, so they start before the people list arrives.
  const documentsLoading = getPatientDocuments();
  const profileLoading = getPatientProfile(user.id, user.email);
  const people = await getPeople(user.id);
  // One person's records at a time (PRO-03); a family member's medical
  // summary is their own profile, kept apart from the account's contacts.
  const person = findPerson(people, params.person);
  const member = person && person.relation !== "self" ? person : null;
  const [profile, memberProfiles, documents, timeline] = await Promise.all([
    profileLoading,
    member ? getMedicalProfiles([member.id]) : null,
    documentsLoading,
    getHealthTimeline(user.id, documentsLoading, person?.id ?? null),
  ]);
  const memberProfile = member && memberProfiles?.[member.id];

  return (
    <>
      {!member && (
        <PreviewNotice
          feature="Vitals tracking"
          detail="The vitals below are sample information. Your documents are real and saved."
        />
      )}
      <DashboardPageHeader
        title="Health records"
        description="Your vitals, documents and medical history in one place."
      />
      <PersonFilter
        people={people}
        active={person}
        href={(id) => patientRoutes.recordsFiltered({ type, person: id })}
      />
      {!member && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {vitals.map((vital) => (
            <VitalCard key={vital.label} vital={vital} />
          ))}
        </div>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <DocumentsTable
          documents={aboutPerson(documents, person?.id ?? null)}
          people={people}
          person={person}
        />
        {memberProfile ? (
          <MedicalProfileCard
            profile={memberProfile}
            viewer="patient"
            className="h-fit"
            action={
              <Link
                href={patientRoutes.settings}
                className="text-sm font-medium text-primary hover:underline"
              >
                Edit
              </Link>
            }
          />
        ) : (
          !member && profile && <MedicalSummaryCard profile={profile} />
        )}
      </div>
      <HealthTimeline
        entries={timeline}
        type={type}
        person={person?.id ?? null}
      />
    </>
  );
}
