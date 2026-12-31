import {
  BadgeCheckIcon,
  CalendarCheckIcon,
  ClockIcon,
  FileHeartIcon,
  FlaskConicalIcon,
  ShieldCheckIcon,
  type LucideIcon,
} from "lucide-react";

export type AboutItem = {
  icon: LucideIcon;
  title: string;
  description: string;
};

export const values: AboutItem[] = [
  {
    icon: BadgeCheckIcon,
    title: "Verified doctors",
    description: "PMDC registration checked before a doctor is listed.",
  },
  {
    icon: ClockIcon,
    title: "On your schedule",
    description: "Each doctor publishes their own hours.",
  },
  {
    icon: ShieldCheckIcon,
    title: "Private by design",
    description:
      "Your records are open only to you and those who treat or test you.",
  },
];

export const aboutFeatures: AboutItem[] = [
  {
    icon: CalendarCheckIcon,
    title: "Online booking",
    description:
      "Pick a time from a verified doctor's own schedule and book it in a few clicks.",
  },
  {
    icon: FileHeartIcon,
    title: "Digital health records",
    description:
      "Your visits, prescriptions, lab reports and documents, together in your account.",
  },
  {
    icon: FlaskConicalIcon,
    title: "Lab test bookings",
    description:
      "Compare prices, book lab tests and receive reports in your account.",
  },
];
