import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";

import { DashboardPageHeader } from "@/components/shared/dashboard-page-header";
import { PaginationLinks } from "@/components/shared/pagination-links";
import { SearchForm } from "@/components/shared/search-form";
import { doctorRoutes } from "@/config/routes";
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
  const query = (searchParam(params.q) ?? "").trim().slice(0, 80);
  const page = Math.max(1, Math.floor(Number(searchParam(params.page)) || 1));
  // From a conversation: the people on the account the doctor is writing to.
  const account = z.uuid().safeParse(searchParam(params.account)).data;
  await requireRole("doctor");

  const { patients, total } = await getDoctorPatients(query, page, account);
  // A page past the end, after patients were found on an earlier one.
  if (patients.length === 0 && page > 1) {
    const kept = new URLSearchParams();
    if (query) kept.set("q", query);
    if (account) kept.set("account", account);
    redirect(
      kept.size ? `${doctorRoutes.patients}?${kept}` : doctorRoutes.patients,
    );
  }

  return (
    <>
      <DashboardPageHeader
        title="Patients"
        description={
          account
            ? "The people on this account who have booked with you."
            : "Everyone who has booked an appointment with you."
        }
        actions={
          <SearchForm
            action={doctorRoutes.patients}
            defaultValue={query}
            keep={{ account: account ?? "" }}
            label="Search patients"
            placeholder="Search name, email or phone"
            className="w-full sm:w-64"
          />
        }
      />
      {account && (
        <Link
          href={doctorRoutes.patients}
          className="text-sm font-medium text-primary hover:underline"
        >
          Show all patients
        </Link>
      )}
      <PatientsPanel patients={patients} searching={Boolean(query)} />
      <PaginationLinks
        basePath={doctorRoutes.patients}
        params={{ q: query, account: account ?? "" }}
        page={page}
        totalPages={Math.ceil(total / PATIENTS_PER_PAGE)}
      />
    </>
  );
}
