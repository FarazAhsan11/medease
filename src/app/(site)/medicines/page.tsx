import { ShoppingBagIcon } from "lucide-react";
import type { Metadata } from "next";

import { Container } from "@/components/layout/container";
import { ComingSoon } from "@/components/shared/coming-soon";
import { PageHeader } from "@/components/shared/page-header";
import { publicRoutes } from "@/config/routes";

export const metadata: Metadata = {
  title: "Medicines",
};

export default function MedicinesPage() {
  return (
    <>
      <PageHeader
        eyebrow="Pharmacy"
        title="Medicines"
        description="Medicine ordering isn't available on MedEase yet."
      />
      <Container className="py-8">
        <ComingSoon
          icon={ShoppingBagIcon}
          title="Medicine ordering is coming soon"
          description="Until then, a doctor can prescribe during a visit, and you can take the printed prescription to any pharmacy."
          action={{ label: "Find a doctor", href: publicRoutes.findDoctor }}
        />
      </Container>
    </>
  );
}
