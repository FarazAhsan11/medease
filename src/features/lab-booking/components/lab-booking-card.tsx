import { CalendarIcon, HouseIcon, PhoneIcon, StoreIcon } from "lucide-react";

import { StatusBadge } from "@/components/shared/status-badge";
import { patientRoutes } from "@/config/routes";
import { BookedForBadge } from "@/features/family/components/booked-for-badge";
import { DoctorCommentNote } from "@/features/lab-booking/components/doctor-comment-note";
import { LabBookingStatusBadge } from "@/features/lab-booking/components/lab-booking-status-badge";
import { LabBookingStatusReason } from "@/features/lab-booking/components/lab-booking-status-reason";
import { OrderTracker } from "@/features/lab-booking/components/order-tracker";
import { ReportTimingNote } from "@/features/lab-booking/components/report-timing-note";
import { PatientLabBookingActions } from "@/features/lab-booking/components/patient-lab-booking-actions";
import {
  formatBookingWhen,
  paymentSummary,
  type LabBooking,
} from "@/features/lab-booking/lib/lab-bookings";
import { LabReportLink } from "@/features/lab-reports/components/lab-report-link";
import { ReportCorrectionNote } from "@/features/lab-reports/components/report-correction-note";
import { ReportSignerNote } from "@/features/lab-reports/components/report-signer-note";
import { formatFee, telHref } from "@/lib/format";
import { formatPhone } from "@/lib/phone";

type LabBookingCardProps = {
  booking: LabBooking;
  // Off where the page has its own (the payment page).
  actions?: boolean;
};

// One of the patient's lab bookings, with its progress.
export function LabBookingCard({
  booking,
  actions = true,
}: LabBookingCardProps) {
  const home = booking.collection === "home";
  const PlaceIcon = home ? HouseIcon : StoreIcon;

  return (
    <article className="rounded-2xl border bg-card p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold">{booking.labName}</h2>
        <LabBookingStatusBadge status={booking.status} />
        <BookedForBadge
          patientName={booking.patientName}
          careRecipientName={booking.careRecipientName}
          careRecipientRelation={booking.careRecipientRelation}
        />
        {booking.labOrderId && (
          <StatusBadge tone="muted">Ordered by your doctor</StatusBadge>
        )}
      </div>

      <ul className="mt-3 grid gap-1 text-sm">
        {booking.items.map((item) => (
          <li key={item.id} className="flex justify-between gap-3">
            <span className="min-w-0 break-words">
              {item.name}
              {item.isPackage && (
                <span className="block text-xs text-muted-foreground">
                  {item.testNames.join(", ")}
                </span>
              )}
            </span>
            <span className="shrink-0 text-muted-foreground">
              {formatFee(item.price)}
            </span>
          </li>
        ))}
      </ul>

      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
        <li className="flex items-center gap-1.5">
          <CalendarIcon className="size-3.5" aria-hidden />
          {formatBookingWhen(booking)}
        </li>
        <li className="flex min-w-0 items-start gap-1.5">
          <PlaceIcon className="mt-px size-3.5 shrink-0" aria-hidden />
          <span className="break-words">
            {home && booking.address
              ? `Home collection at ${booking.address.area}, ${booking.address.city}`
              : `Lab visit at ${booking.branchName ? `${booking.branchName}, ` : ""}${booking.labAddress}`}
          </span>
        </li>
        <li className="flex items-center gap-1.5">
          <PhoneIcon className="size-3.5" aria-hidden />
          <a href={telHref(booking.labPhone)} className="hover:text-foreground">
            {formatPhone(booking.labPhone)}
          </a>
        </li>
        <li className="font-medium text-foreground">
          {formatFee(booking.total)}
          {booking.collectionFee > 0 &&
            ` incl. ${formatFee(booking.collectionFee)} collection`}
          <span className="font-normal text-muted-foreground">
            {" "}
            · {paymentSummary(booking)}
          </span>
        </li>
      </ul>

      {booking.statusReason && (
        <div className="mt-4">
          <LabBookingStatusReason booking={booking} audience="patient" />
        </div>
      )}

      {actions && <PatientLabBookingActions booking={booking} />}

      {booking.status !== "cancelled" &&
        booking.status !== "awaiting_payment" && (
          <div className="mt-5 border-t pt-5">
            <OrderTracker
              status={booking.status}
              steps={{ booked: booking.createdAt, ...booking.steps }}
              timezone={booking.timezone}
            />
            <ReportTimingNote
              booking={booking}
              audience="patient"
              className="mt-4"
            />
            {booking.status === "report_ready" &&
              (booking.reportId ? (
                <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
                  <LabReportLink
                    href={patientRoutes.labReport(booking.reportId)}
                  />
                  <p className="text-xs text-muted-foreground">
                    {booking.labOrderId
                      ? "Also in your health records, and sent to your doctor."
                      : "Also in your health records."}
                  </p>
                  {booking.reportSigner && (
                    <ReportSignerNote
                      signer={booking.reportSigner}
                      className="basis-full"
                    />
                  )}
                  {booking.reportCorrection && (
                    <ReportCorrectionNote
                      correction={booking.reportCorrection}
                      previousHref={patientRoutes.labReport(
                        booking.reportCorrection.previousReportId,
                      )}
                      className="basis-full"
                    />
                  )}
                </div>
              ) : (
                <p className="mt-4 text-xs text-muted-foreground">
                  Collect your report from the lab or ask them how they&apos;ll
                  send it.
                </p>
              ))}
            {booking.doctorComment && (
              <div className="mt-4">
                <DoctorCommentNote
                  comment={booking.doctorComment}
                  timezone={booking.timezone}
                />
              </div>
            )}
          </div>
        )}
    </article>
  );
}
