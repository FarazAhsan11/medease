import {
  BadgeCheckIcon,
  HouseIcon,
  ShieldCheckIcon,
  type LucideIcon,
} from "lucide-react";

export type Highlight = {
  icon: LucideIcon;
  title: string;
  description: string;
};

export const highlights: Highlight[] = [
  {
    icon: BadgeCheckIcon,
    title: "Verified doctors",
    description:
      "Our team checks each doctor's PMDC registration before patients can book them.",
  },
  {
    icon: HouseIcon,
    title: "Home sample collection",
    description:
      "Labs that offer it send a collector to your home, at a time you choose.",
  },
  {
    icon: ShieldCheckIcon,
    title: "Private consultations",
    description:
      "Video calls are encrypted between you and your doctor, and only the two of you can join.",
  },
];
