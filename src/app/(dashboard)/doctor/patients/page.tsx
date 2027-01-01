import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";

import { PaginationLinks } from "@/components/shared/pagination-links";
import { doctorRoutes } from "@/config/routes";
import { PatientSearch } from "@/features/doctor-dashboard/components/patient-search";
import { PatientsPanel } from "@/features/doctor-dashboard/components/patients-panel";
import { getDoctorPatients } from "@/features/doctor-dashboard/data/doctor-lists";
import { PATIENTS_PER_PAGE } from "@/features/doctor-dashboard/lib/practice";
import { requireRole } from "@/lib/auth/session";
import { searchParam } from "@/lib/directory-search";

export const metadata: Metadata = {
  title: "Patients",
};

export default async function DoctorPatientsPage({
  searchParams,
}: PageProps<"/doctor/patients">) {
  const params = await searchParams;
  const page = Math.max(1, Math.floor(Number(searchParam(params.page)) || 1));
  // From a conversation: the people on the account the doctor is writing to.
  const account = z.uuid().safeParse(searchParam(params.account)).data;
  await requireRole("doctor");

  const { patients, total } = await getDoctorPatients("", page, account);
  // A page past the end, after patients were found on an earlier one.
  if (patients.length === 0 && page > 1) {
    redirect(
      account
        ? `${doctorRoutes.patients}?account=${account}`
        : doctorRoutes.patients,
    );
  }

  return (
    <PatientSearch
      // A search doesn't carry over between one account and everyone.
      key={account ?? "everyone"}
      accountId={account}
      description={
        account
          ? "The people on this account who have booked with you."
          : "Everyone who has booked an appointment with you."
      }
    >
      {account && (
        <Link
          href={doctorRoutes.patients}
          className="text-sm font-medium text-primary hover:underline"
        >
          Show all patients
        </Link>
      )}
      <PatientsPanel patients={patients} searching={false} />
      <PaginationLinks
        basePath={doctorRoutes.patients}
        params={{ account: account ?? "" }}
        page={page}
        totalPages={Math.ceil(total / PATIENTS_PER_PAGE)}
      />
    </PatientSearch>
  );
}
