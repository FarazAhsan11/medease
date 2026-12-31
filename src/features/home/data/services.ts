import {
  BotIcon,
  FlaskConicalIcon,
  PillIcon,
  StethoscopeIcon,
  type LucideIcon,
} from "lucide-react";

import { publicRoutes } from "@/config/routes";

export type Service = {
  icon: LucideIcon;
  title: string;
  description: string;
  href: string;
  comingSoon?: boolean;
};

// Only what works today reads as available (SUP-07).
export const getServices = (assistantAvailable: boolean): Service[] => [
  {
    icon: StethoscopeIcon,
    title: "Find a Doctor",
    description:
      "Browse verified specialists and book a consultation at a time that suits you.",
    href: publicRoutes.findDoctor,
  },
  {
    icon: FlaskConicalIcon,
    title: "Lab Test Booking",
    description:
      "Compare prices at verified labs and book a lab visit or home sample collection.",
    href: publicRoutes.labTests,
  },
  {
    icon: BotIcon,
    title: "AI Health Assistant",
    description:
      "Describe your symptoms and get guidance on which specialist to see.",
    href: publicRoutes.talkToAi,
    comingSoon: !assistantAvailable,
  },
  {
    icon: PillIcon,
    title: "Order Medicines",
    description: "Order the medicines on your prescription online.",
    href: publicRoutes.medicines,
    comingSoon: true,
  },
];
