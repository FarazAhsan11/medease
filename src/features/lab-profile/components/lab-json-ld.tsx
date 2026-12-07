import type { BookingLab } from "@/features/lab-booking/data/booking-options";
import type { PublicAccreditation } from "@/features/lab-profile/data/lab-profile";
import {
  accreditationTitle,
  type LabBranch,
} from "@/features/lab-profile/lib/lab-profile";
import { weekdayNames } from "@/lib/datetime";

type LabJsonLdProps = {
  lab: BookingLab;
  branches: LabBranch[];
  accreditations: PublicAccreditation[];
  url: string;
};

// schema.org DiagnosticLab, each branch a department with its address and
// hours, so search engines can show where and when.
export function LabJsonLd({ lab, branches, accreditations, url }: LabJsonLdProps) {
  const data = {
    "@context": "https://schema.org",
    "@type": "DiagnosticLab",
    name: lab.name,
    url,
    telephone: lab.phone,
    ...(lab.about && { description: lab.about }),
    ...(accreditations.length > 0 && {
      hasCredential: accreditations.map((accreditation) => ({
        "@type": "EducationalOccupationalCredential",
        credentialCategory: "accreditation",
        name: accreditationTitle(accreditation),
        identifier: accreditation.certificateNumber,
        validUntil: accreditation.validUntil,
      })),
    }),
    department: branches.map((branch) => ({
      "@type": "DiagnosticLab",
      name: `${lab.name}, ${branch.name}`,
      telephone: branch.phone ?? lab.phone,
      address: {
        "@type": "PostalAddress",
        streetAddress: `${branch.streetAddress}, ${branch.area}`,
        addressLocality: branch.city,
        addressCountry: "PK",
      },
      ...(branch.latitude !== null &&
        branch.longitude !== null && {
          geo: {
            "@type": "GeoCoordinates",
            latitude: branch.latitude,
            longitude: branch.longitude,
          },
        }),
      openingHoursSpecification: branch.hours.map((range) => ({
        "@type": "OpeningHoursSpecification",
        dayOfWeek: `https://schema.org/${weekdayNames[range.weekday]}`,
        opens: range.start,
        closes: range.end,
      })),
    })),
  };

  return (
    <script
      type="application/ld+json"
      // Escaped so text the lab wrote can't close the script tag.
      dangerouslySetInnerHTML={{
        __html: JSON.stringify(data).replace(/</g, "\u003c"),
      }}
    />
  );
}
