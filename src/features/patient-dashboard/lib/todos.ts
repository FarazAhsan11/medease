// The patient overview's to-do list (DASH-01). The database decides what's
// due (get_patient_todos); this turns each row into words and a link. Safe to
// import from client components.

import { patientRoutes } from "@/config/routes";
import {
  CLINIC_TIMEZONE,
  formatDate,
  formatDateKey,
  formatTime,
} from "@/lib/datetime";
import { formatFee } from "@/lib/format";

export type PatientTodoKind =
  "book_tests" | "follow_up" | "report_ready" | "payment_due" | "profile";

export type PatientTodo = {
  key: string;
  kind: PatientTodoKind;
  // The order, doctor, report, booking or person the link opens.
  refId: string;
  careRecipientId: string;
  // The doctor or lab, where there is one.
  label: string | null;
  // When the order was made, the report released or the payment hold ends.
  dueAt: string | null;
  // A follow-up's "YYYY-MM-DD" day.
  dueOn: string | null;
  urgent: boolean;
  amount: number | null;
};

export type PatientTodoRow = {
  kind: PatientTodoKind;
  ref_id: string;
  care_recipient_id: string;
  label: string | null;
  due_at: string | null;
  due_on: string | null;
  urgent: boolean;
  amount: number | null;
};

export const toPatientTodo = (row: PatientTodoRow): PatientTodo => ({
  key: `${row.kind}:${row.ref_id}:${row.care_recipient_id}`,
  kind: row.kind,
  refId: row.ref_id,
  careRecipientId: row.care_recipient_id,
  label: row.label,
  dueAt: row.due_at,
  dueOn: row.due_on,
  urgent: row.urgent,
  amount: row.amount,
});

export type TodoText = {
  title: string;
  detail: string;
  href: string;
  // Opens a file rather than a page (a report on a signed link).
  file: boolean;
};

// `today` is the patient's "YYYY-MM-DD" day, for overdue follow-ups.
export function describeTodo(todo: PatientTodo, today: string): TodoText {
  switch (todo.kind) {
    case "book_tests":
      return {
        title: todo.urgent
          ? "Book the urgent tests your doctor ordered"
          : "Book the tests your doctor ordered",
        detail: [
          todo.label && `Ordered by ${todo.label}`,
          todo.dueAt && formatDate(todo.dueAt, CLINIC_TIMEZONE),
        ]
          .filter(Boolean)
          .join(" · "),
        href: patientRoutes.labOrder(todo.refId),
        file: false,
      };
    case "follow_up": {
      const day = todo.dueOn ? formatDateKey(todo.dueOn) : null;
      const overdue = todo.dueOn !== null && todo.dueOn < today;
      return {
        title: "Book your follow-up visit",
        detail: [todo.label, day && (overdue ? `was due ${day}` : `due ${day}`)]
          .filter(Boolean)
          .join(", "),
        href: patientRoutes.bookDoctor(todo.refId),
        file: false,
      };
    }
    case "report_ready":
      return {
        title: "A lab report is ready",
        detail: [
          todo.label,
          todo.dueAt && formatDate(todo.dueAt, CLINIC_TIMEZONE),
        ]
          .filter(Boolean)
          .join(" · "),
        href: patientRoutes.labReport(todo.refId),
        file: true,
      };
    case "payment_due":
      return {
        title: "Pay for your lab booking",
        detail: [
          todo.amount !== null && formatFee(todo.amount),
          todo.label,
          todo.dueAt && `held until ${formatTime(todo.dueAt, CLINIC_TIMEZONE)}`,
        ]
          .filter(Boolean)
          .join(" · "),
        href: patientRoutes.labBookingPayment(todo.refId),
        file: false,
      };
    case "profile":
      return {
        title: "Finish your profile",
        detail:
          "Add your date of birth, gender and an emergency contact for your doctors.",
        href: patientRoutes.settings,
        file: false,
      };
  }
}
