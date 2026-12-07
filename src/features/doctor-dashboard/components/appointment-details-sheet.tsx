"use client";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import type { AppointmentNote } from "@/features/appointments/lib/appointment-notes";
import type { Appointment } from "@/features/appointments/lib/appointments";
import { AppointmentDetails } from "@/features/doctor-dashboard/components/appointment-details";
import type { LabOrder } from "@/features/lab-orders/lib/lab-orders";
import type { MedicalProfile } from "@/features/medical-profile/lib/medical-profile";
import type { PrescriptionSummary } from "@/features/prescriptions/lib/prescriptions";
import type { VisitSummary } from "@/features/visit-summaries/lib/visit-summaries";
import { formatDateTime } from "@/lib/datetime";

type AppointmentDetailsSheetProps = {
  appointment: Appointment;
  notes: AppointmentNote | null;
  previousVisits: number;
  prescription: PrescriptionSummary | null;
  summary: VisitSummary | null;
  labOrder: LabOrder | null;
  profile: MedicalProfile | null;
};

export function AppointmentDetailsSheet(props: AppointmentDetailsSheetProps) {
  const { appointment } = props;

  return (
    <Sheet>
      <SheetTrigger render={<Button size="sm" variant="outline" />}>
        Details
      </SheetTrigger>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader className="border-b">
          <SheetTitle>Appointment details</SheetTitle>
          <SheetDescription>
            {formatDateTime(appointment.startsAt, appointment.timezone)}
          </SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-6">
          <AppointmentDetails {...props} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
