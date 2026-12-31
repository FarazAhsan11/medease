import { ShoppingBagIcon } from "lucide-react";
import type { Metadata } from "next";

import { ComingSoon } from "@/components/shared/coming-soon";
import { DashboardPageHeader } from "@/components/shared/dashboard-page-header";
import { patientRoutes } from "@/config/routes";

export const metadata: Metadata = {
  title: "Medicines",
};

export default function PatientMedicinesPage() {
  return (
    <>
      <DashboardPageHeader
        title="Medicines"
        description="Medicine ordering isn't available on MedEase yet."
      />
      <ComingSoon
        icon={ShoppingBagIcon}
        title="Medicine ordering is coming soon"
        description="Until then, print your prescription and take it to any pharmacy."
        action={{
          label: "See my prescriptions",
          href: patientRoutes.prescriptions,
        }}
      />
    </>
  );
}
