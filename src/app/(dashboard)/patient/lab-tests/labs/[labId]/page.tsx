import { FlaskConicalIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { BackLink } from "@/components/shared/back-link";
import { EmptyState } from "@/components/shared/empty-state";
import { buttonVariants } from "@/components/ui/button";
import { patientRoutes } from "@/config/routes";
import { getPatientAddresses } from "@/features/addresses/data/addresses";
import { getFamilyMembers } from "@/features/family/data/family-members";
import { familyMemberName } from "@/features/family/lib/family-members";
import { relationLabels } from "@/features/family/lib/relations";
import { BookingLabCard } from "@/features/lab-booking/components/booking-lab-card";
import { LabBookingForm } from "@/features/lab-booking/components/lab-booking-form";
import { getLabBookingOptions } from "@/features/lab-booking/data/booking-options";
import { itemKey } from "@/features/lab-booking/lib/lab-bookings";
import { OrderPrefillNotice } from "@/features/lab-orders/components/order-prefill-notice";
import {
  getLabOrder,
  getOrderBookings,
} from "@/features/lab-orders/data/lab-orders";
import { remainingTests } from "@/features/lab-orders/lib/lab-orders";
import { onlinePaymentsEnabled } from "@/features/payments/lib/payment-provider.server";
import { requireRole } from "@/lib/auth/session";
import { searchParam } from "@/lib/directory-search";

export const metadata: Metadata = {
  title: "Book lab tests",
};

const isUuid = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export default async function PatientBookLabPage({
  params,
  searchParams,
}: PageProps<"/patient/lab-tests/labs/[labId]">) {
  const [{ labId }, query, user] = await Promise.all([
    params,
    searchParams,
    requireRole("patient"),
  ]);
  if (!isUuid(labId)) notFound();

  const orderId = searchParam(query.order);
  const [options, addresses, familyMembers, foundOrder, orderBookings] =
    await Promise.all([
      getLabBookingOptions(labId),
      getPatientAddresses(user.id),
      getFamilyMembers(user.id),
      // Read through row level security: only the patient's own order.
      isUuid(orderId) ? getLabOrder(orderId) : null,
      isUuid(orderId) ? getOrderBookings([orderId]) : [],
    ]);
  if (!options) notFound();
  const activeOrder = foundOrder?.status === "active" ? foundOrder : null;
  // The ordered tests not booked yet. Once every one is booked, this is an
  // ordinary booking.
  const toBook = activeOrder ? remainingTests(activeOrder, orderBookings) : [];
  const order = toBook.length > 0 ? activeOrder : null;

  // Start with what the patient picked, if this lab still offers it, or with
  // the tests of their doctor's order that this lab does.
  const start = order
    ? options.items
        .filter(
          (item) =>
            item.testTypeId &&
            toBook.some((test) => test.id === item.testTypeId),
        )
        .map((item) => item.key)
    : [
        itemKey("test", searchParam(query.test)),
        itemKey("package", searchParam(query.package)),
      ].filter((key) => options.items.some((item) => item.key === key));
  const notOffered = toBook.filter(
    (test) => !options.items.some((item) => item.testTypeId === test.id),
  );
  const orderRecipient = familyMembers.some(
    (member) => member.id === order?.careRecipientId,
  )
    ? order?.careRecipientId
    : null;

  return (
    <>
      <BackLink
        href={
          order ? patientRoutes.labOrder(order.id) : patientRoutes.bookLabTests
        }
      >
        {order ? "Back to your doctor's tests" : "Back to lab tests"}
      </BackLink>
      {order && (
        <OrderPrefillNotice
          order={order}
          tests={toBook}
          notOffered={notOffered}
        />
      )}
      <div className="grid gap-6 xl:grid-cols-[320px_minmax(0,1fr)]">
        <BookingLabCard
          lab={options.lab}
          areas={options.areas}
          freeAbove={options.freeAbove}
        />
        {options.items.length > 0 ? (
          <LabBookingForm
            labId={options.lab.id}
            items={options.items}
            initialSelected={start}
            areas={options.areas}
            freeAbove={options.freeAbove}
            collectionDays={options.collectionDays}
            branches={options.branches}
            visitDaysByBranch={options.visitDaysByBranch}
            addresses={addresses}
            recipients={familyMembers.map((member) => ({
              value: member.id,
              label: `${familyMemberName(member)} (${relationLabels[member.relation].toLowerCase()})`,
            }))}
            initialRecipientId={orderRecipient}
            labOrderId={order?.id}
            onlinePayments={onlinePaymentsEnabled()}
          />
        ) : (
          <EmptyState
            icon={FlaskConicalIcon}
            title="This lab has no tests listed right now"
            description="Compare other labs for the test you need."
            action={
              <Link
                href={patientRoutes.bookLabTests}
                className={buttonVariants()}
              >
                Find a lab test
              </Link>
            }
          />
        )}
      </div>
    </>
  );
}
