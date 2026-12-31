import type { ReactNode } from "react";

import type { DashboardRole } from "@/config/dashboards";
import { AuthVisual } from "@/features/auth/components/auth-visual";
import {
  RoleSwitch,
  type AuthMode,
} from "@/features/auth/components/role-switch";

type AuthShellProps = {
  title: string;
  description: string;
  role: DashboardRole;
  mode?: AuthMode;
  children: ReactNode;
};

const visuals: Record<
  DashboardRole,
  { image?: string; title: string; description: string }
> = {
  patient: {
    image: "/images/auth-patient.png",
    title: "See a verified doctor from home",
    description:
      "Book a time that suits you, join by video and keep your prescriptions in one place.",
  },
  doctor: {
    image: "/images/auth-doctor.png",
    title: "Your schedule, visits and prescriptions together",
    description:
      "Set your own hours, see patients by video and issue prescriptions online.",
  },
  lab: {
    title: "Bookings, home collections and reports in one place",
    description:
      "List your tests and prices, manage visits and send reports to patients.",
  },
  admin: {
    title: "Checked before patients can book",
    description:
      "Doctors and labs are listed only after the team approves them.",
  },
};

export function AuthShell({
  title,
  description,
  role,
  mode,
  children,
}: AuthShellProps) {
  return (
    <div className="grid min-h-[calc(100dvh-4rem)] gap-6 p-4 lg:grid-cols-2">
      <AuthVisual {...visuals[role]} />
      <div className="flex items-center justify-center py-10">
        <div className="w-full max-w-sm">
          {mode && <RoleSwitch role={role} mode={mode} />}
          <h1 className="mt-8 text-2xl font-semibold">{title}</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">{description}</p>
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </div>
  );
}
