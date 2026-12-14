import { ShoppingBagIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { DashboardPageHeader } from "@/components/shared/dashboard-page-header";
import { buttonVariants } from "@/components/ui/button";
import { patientRoutes } from "@/config/routes";
import { PatientCertificates } from "@/features/certificates/components/patient-certificates";
import { listPatientCertificates } from "@/features/certificates/data/certificates";
import { PersonFilter } from "@/features/family/components/person-filter";
import { getPeople } from "@/features/family/data/people";
import { findPerson } from "@/features/family/lib/people";
import { PatientPrescriptions } from "@/features/prescriptions/components/patient-prescriptions";
import { listPatientPrescriptions } from "@/features/prescriptions/data/prescriptions";
import { requireRole } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "Prescriptions",
};

export default async function PatientPrescriptionsPage({
  searchParams,
}: PageProps<"/patient/prescriptions">) {
  const user = await requireRole("patient");
  const [people, params] = await Promise.all([
    getPeople(user.id),
    searchParams,
  ]);
  // One person's at a time (PRO-03), filtered in the queries.
  const person = findPerson(people, params.person);
  const [prescriptions, certificates] = await Promise.all([
    listPatientPrescriptions(user.id, person?.id),
    listPatientCertificates(user.id, person?.id),
  ]);

  return (
    <>
      <DashboardPageHeader
        title="Prescriptions"
        description="Medicines from your doctors, how to take them, and for how long, plus any medical certificates."
        actions={
          <Link
            href={patientRoutes.medicines}
            className={buttonVariants({
              variant: "outline",
              className: "h-9 gap-1.5 px-4",
            })}
          >
            <ShoppingBagIcon aria-hidden />
            Order medicines
          </Link>
        }
      />
      <PersonFilter
        people={people}
        active={person}
        href={patientRoutes.prescriptionsFor}
      />
      <PatientPrescriptions prescriptions={prescriptions} />
      <PatientCertificates certificates={certificates} />
    </>
  );
}
