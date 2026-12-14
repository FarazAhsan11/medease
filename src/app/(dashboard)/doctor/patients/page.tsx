import type { Metadata } from "next";
import { redirect } from "next/navigation";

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
  await requireRole("doctor");

  const { patients, total } = await getDoctorPatients(query, page);
  // A page past the end, after patients were found on an earlier one.
  if (patients.length === 0 && page > 1) {
    redirect(
      query
        ? `${doctorRoutes.patients}?${new URLSearchParams({ q: query })}`
        : doctorRoutes.patients,
    );
  }

  return (
    <>
      <DashboardPageHeader
        title="Patients"
        description="Everyone who has booked an appointment with you."
        actions={
          <SearchForm
            action={doctorRoutes.patients}
            defaultValue={query}
            label="Search patients"
            placeholder="Search name, email or phone"
            className="w-full sm:w-64"
          />
        }
      />
      <PatientsPanel patients={patients} searching={Boolean(query)} />
      <PaginationLinks
        basePath={doctorRoutes.patients}
        params={{ q: query }}
        page={page}
        totalPages={Math.ceil(total / PATIENTS_PER_PAGE)}
      />
    </>
  );
}
