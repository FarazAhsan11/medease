"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { PanelCard } from "@/components/shared/panel-card";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Badge } from "@/components/ui/badge";
import type { AppointmentNote } from "@/features/appointments/lib/appointment-notes";
import type { Appointment } from "@/features/appointments/lib/appointments";
import { doctorRoutes } from "@/config/routes";
import { AppointmentDetails } from "@/features/doctor-dashboard/components/appointment-details";
import type { MedicalProfile } from "@/features/medical-profile/lib/medical-profile";
import type { LabOrder } from "@/features/lab-orders/lib/lab-orders";
import type { PrescriptionSummary } from "@/features/prescriptions/lib/prescriptions";
import type { VisitSummary } from "@/features/visit-summaries/lib/visit-summaries";
import { JoinCallButton } from "@/features/video-call/components/join-call-button";
import { useCallPresence } from "@/features/video-call/hooks/use-call-presence";
import { formatDateTime, formatTime } from "@/lib/datetime";
import { cn } from "@/lib/utils";

type AppointmentsPanelProps = {
  appointments: Appointment[];
  notes: Record<string, AppointmentNote>;
  previousVisits: Record<string, number>;
  prescriptions: Record<string, PrescriptionSummary>;
  summaries: Record<string, VisitSummary>;
  labOrders: Record<string, LabOrder>;
  // By care recipient id.
  profiles: Record<string, MedicalProfile>;
  // Shown when nothing is booked today.
  nextAppointment: Appointment | null;
};

export function AppointmentsPanel({
  appointments,
  notes,
  previousVisits,
  prescriptions,
  summaries,
  labOrders,
  profiles,
  nextAppointment,
}: AppointmentsPanelProps) {
  const [selectedId, setSelectedId] = useState(appointments[0]?.id);
  const selected = appointments.find((item) => item.id === selectedId);
  const { presence, openIds } = useCallPresence(appointments);

  // Say so once when someone starts waiting; the badge stays on their row.
  const announced = useRef(new Set<string>());
  useEffect(() => {
    for (const [id, state] of Object.entries(presence)) {
      if (state !== "waiting" || announced.current.has(id)) continue;
      announced.current.add(id);
      const appointment = appointments.find((item) => item.id === id);
      if (appointment) {
        toast.info(`${appointment.careRecipientName} is waiting in the call.`);
      }
    }
  }, [presence, appointments]);
  // Cancelled visits stay listed but aren't counted, matching the stat above.
  const booked = appointments.filter(
    (item) => item.status !== "cancelled",
  ).length;

  return (
    <div
      className={cn(
        "grid items-start gap-6",
        selected && "lg:grid-cols-[minmax(0,1fr)_360px]",
      )}
    >
      <PanelCard
        title="Today's schedule"
        description={booked === 1 ? "1 appointment" : `${booked} appointments`}
      >
        {appointments.length > 0 ? (
          <ul className="divide-y">
            {appointments.map((appointment) => {
              const active = appointment.id === selectedId;
              const inCall = presence[appointment.id];

              return (
                <li
                  key={appointment.id}
                  className={cn(
                    "flex items-center",
                    active && "bg-secondary/60",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedId(appointment.id)}
                    aria-pressed={active}
                    className={cn(
                      "flex min-w-0 flex-1 items-center gap-3 px-5 py-4 text-left transition-colors",
                      !active && "hover:bg-muted/60",
                      appointment.status === "cancelled" && "opacity-60",
                    )}
                  >
                    <UserAvatar name={appointment.careRecipientName} />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
                        {appointment.careRecipientName}
                        {inCall && (
                          <Badge
                            variant="outline"
                            className={cn(
                              "border-transparent",
                              inCall === "waiting"
                                ? "bg-warning-soft text-foreground"
                                : "bg-success-soft text-foreground",
                            )}
                          >
                            {inCall === "waiting" ? "Waiting" : "In call"}
                          </Badge>
                        )}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {appointment.status === "cancelled"
                          ? "Cancelled"
                          : (appointment.reason ?? "No reason given")}
                      </span>
                    </span>
                    <Badge variant={active ? "default" : "secondary"}>
                      {formatTime(appointment.startsAt, appointment.timezone)}
                    </Badge>
                  </button>
                  {openIds.has(appointment.id) && (
                    <JoinCallButton
                      startsAt={appointment.startsAt}
                      endsAt={appointment.endsAt}
                      href={doctorRoutes.consultation(appointment.id)}
                      variant={inCall === "waiting" ? "default" : "secondary"}
                      className="mr-4 shrink-0"
                    />
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="px-5 py-10 text-center text-sm text-muted-foreground">
            No appointments today.
            {nextAppointment &&
              ` Next: ${nextAppointment.careRecipientName}, ${formatDateTime(nextAppointment.startsAt, nextAppointment.timezone)}.`}
          </p>
        )}
      </PanelCard>
      {selected && (
        <PanelCard title="Patient details">
          <div className="p-5">
            <AppointmentDetails
              appointment={selected}
              notes={notes[selected.id] ?? null}
              previousVisits={previousVisits[selected.id] ?? 0}
              prescription={prescriptions[selected.id] ?? null}
              summary={summaries[selected.id] ?? null}
              labOrder={labOrders[selected.id] ?? null}
              profile={profiles[selected.careRecipientId] ?? null}
            />
          </div>
        </PanelCard>
      )}
    </div>
  );
}
