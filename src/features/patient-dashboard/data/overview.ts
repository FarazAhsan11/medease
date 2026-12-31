import {
  BotIcon,
  FlaskConicalIcon,
  ShoppingBagIcon,
  StethoscopeIcon,
  type LucideIcon,
} from "lucide-react";

import { patientRoutes } from "@/config/routes";

export type QuickAction = {
  title: string;
  description: string;
  href: string;
  icon: LucideIcon;
};

export const getQuickActions = (assistantAvailable: boolean): QuickAction[] => [
  {
    title: "Book a doctor",
    description: "Find a specialist",
    href: patientRoutes.findDoctor,
    icon: StethoscopeIcon,
  },
  {
    title: "Book a lab test",
    description: "Home collection",
    href: patientRoutes.bookLabTests,
    icon: FlaskConicalIcon,
  },
  {
    title: "Medicines",
    description: "Ordering coming soon",
    href: patientRoutes.medicines,
    icon: ShoppingBagIcon,
  },
  {
    title: "Talk to AI",
    description: assistantAvailable ? "Check symptoms" : "Coming soon",
    href: patientRoutes.talkToAi,
    icon: BotIcon,
  },
];
