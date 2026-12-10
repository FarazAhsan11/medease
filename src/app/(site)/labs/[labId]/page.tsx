import { CalendarPlusIcon, FlaskConicalIcon, PhoneIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { z } from "zod";

import { Container } from "@/components/layout/container";
import { BackLink } from "@/components/shared/back-link";
import { IconTile } from "@/components/shared/icon-tile";
import { buttonVariants } from "@/components/ui/button";
import { patientRoutes, publicRoutes } from "@/config/routes";
import { HomeCollectionSummary } from "@/features/lab-booking/components/home-collection-summary";
import { getLabBookingOptions } from "@/features/lab-booking/data/booking-options";
import { AccreditationBadges } from "@/features/lab-profile/components/accreditation-badges";
import { LabJsonLd } from "@/features/lab-profile/components/lab-json-ld";
import { LabPriceList } from "@/features/lab-profile/components/lab-price-list";
import { PublicBranchCard } from "@/features/lab-profile/components/public-branch-card";
import { getPublicAccreditations } from "@/features/lab-profile/data/lab-profile";
import { getSiteUrl } from "@/lib/env.server";
import { telHref } from "@/lib/format";
import { formatPhone } from "@/lib/phone";

// Read once for the metadata and the page.
const getLab = cache(async (labId: string) =>
  z.uuid().safeParse(labId).success
    ? getLabBookingOptions(labId, { collectionWindows: false })
    : null,
);

export async function generateMetadata({
  params,
}: PageProps<"/labs/[labId]">): Promise<Metadata> {
  const options = await getLab((await params).labId);
  if (!options) return { title: "Lab not found" };

  const cities = [...new Set(options.branches.map((branch) => branch.city))];
  return {
    title: `${options.lab.name}: tests, prices and branches`,
    description:
      options.lab.about ??
      `Book lab tests at ${options.lab.name}${cities.length > 0 ? ` in ${cities.join(", ")}` : ""}. Prices, opening hours and home collection.`,
    alternates: {
      canonical: `${getSiteUrl()}${publicRoutes.lab(options.lab.id)}`,
    },
  };
}

// A verified lab's public page (LAB-14): what it is, where its branches are
// and when they're open, accreditations MedEase checked, and its prices.
export default async function LabPage({ params }: PageProps<"/labs/[labId]">) {
  const { labId } = await params;
  const [options, accreditations] = await Promise.all([
    getLab(labId),
    z.uuid().safeParse(labId).success ? getPublicAccreditations(labId) : [],
  ]);
  if (!options) notFound();
  const { lab, branches, items } = options;

  return (
    <Container className="space-y-6 py-8">
      <LabJsonLd
        lab={lab}
        branches={branches}
        accreditations={accreditations}
        url={`${getSiteUrl()}${publicRoutes.lab(lab.id)}`}
      />
      <BackLink href={publicRoutes.labTests}>Back to lab tests</BackLink>

      <section className="flex flex-col gap-5 rounded-2xl border bg-card p-6 md:flex-row md:items-start">
        <IconTile icon={FlaskConicalIcon} size="lg" />
        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <h1 className="text-2xl font-semibold break-words">{lab.name}</h1>
            <p className="text-sm text-muted-foreground">Verified by MedEase</p>
          </div>
          {accreditations.length > 0 && (
            <AccreditationBadges accreditations={accreditations} />
          )}
          {lab.about && (
            <p className="text-sm break-words whitespace-pre-line">
              {lab.about}
            </p>
          )}
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <PhoneIcon className="size-4 shrink-0" aria-hidden />
            <a href={telHref(lab.phone)} className="hover:underline">
              {formatPhone(lab.phone)}
            </a>
          </p>
        </div>
        {items.length > 0 && (
          // Guests are sent to log in first, then back here.
          <Link
            href={patientRoutes.bookLab(lab.id)}
            className={buttonVariants({ className: "h-9 gap-1.5 px-4" })}
          >
            <CalendarPlusIcon aria-hidden />
            Book tests
          </Link>
        )}
      </section>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-6">
          <section className="space-y-3">
            <h2 className="text-base font-semibold">
              {branches.length === 1
                ? "Where to visit"
                : `${branches.length} places to visit`}
            </h2>
            <ul className="grid gap-3">
              {branches.map((branch) => (
                <PublicBranchCard
                  key={branch.id}
                  branch={branch}
                  labPhone={lab.phone}
                />
              ))}
            </ul>
          </section>
          <section className="space-y-3">
            <h2 className="text-base font-semibold">Tests and prices</h2>
            {items.length > 0 ? (
              <LabPriceList labId={lab.id} items={items} />
            ) : (
              <p className="text-sm text-muted-foreground">
                This lab has no tests listed right now.
              </p>
            )}
          </section>
        </div>
        <aside className="h-fit rounded-2xl border bg-card p-5">
          <HomeCollectionSummary
            areas={options.areas}
            freeAbove={options.freeAbove}
          />
        </aside>
      </div>
    </Container>
  );
}
