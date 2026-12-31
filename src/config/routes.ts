// A path with the filters that are set, as a query string.
function withFilters(
  path: string,
  filters: Record<string, string | null | undefined>,
) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) search.set(key, value);
  }
  return search.size ? `${path}?${search}` : path;
}

// One page for every role, outside the role areas that redirect to it.
export const twoFactorRoute = "/two-factor";
export const consentRoute = "/consent";
// Opened from an email, so it works without signing in.
export const unsubscribeRoute = "/unsubscribe";
// The stand-in payment provider's checkout page (development only).
export const testCheckoutRoute = "/test-checkout";

export const legalRoutes = {
  index: "/legal",
  document: (slug: string) => `/legal/${slug}`,
  privacy: "/legal/privacy",
  terms: "/legal/terms",
  telemedicineConsent: "/legal/telemedicine-consent",
  refunds: "/legal/refunds",
  partnerTerms: "/legal/partner-terms",
  aiAssistantNotice: "/legal/ai-assistant-notice",
} as const;

// Signed-in flows live inside each role's dashboard so the UI never switches
// to the public site mid-task. Public pages link here for booking actions.
export const patientRoutes = {
  home: "/patient",
  findDoctor: "/patient/find-doctor",
  bookDoctor: (doctorId: string) => `/patient/find-doctor/${doctorId}`,
  appointments: "/patient/appointments",
  labTests: "/patient/lab-tests",
  bookLabTests: "/patient/lab-tests/book",
  // Opens the report on a short-lived signed link.
  labReport: (reportId: string) => `/patient/lab-tests/reports/${reportId}`,
  // A new day or window for one booking (LAB-20).
  rescheduleLabBooking: (bookingId: string) =>
    `/patient/lab-tests/bookings/${bookingId}/reschedule`,
  // Paying online, and where the checkout sends the patient back (PAY-07).
  labBookingPayment: (bookingId: string) =>
    `/patient/lab-tests/bookings/${bookingId}/payment`,
  // One test compared across labs.
  labTest: (testId: string) => `/patient/lab-tests/book/${testId}`,
  // Labs compared for the tests a doctor ordered (RX-04).
  labOrder: (orderId: string) => `/patient/lab-tests/orders/${orderId}`,
  // Booking at one lab, starting with the test or package the patient picked,
  // or with the tests of a doctor's order.
  bookLab: (
    labId: string,
    start?: { test?: string; package?: string; order?: string },
  ) => {
    const query = start?.test
      ? `?test=${start.test}`
      : start?.package
        ? `?package=${start.package}`
        : start?.order
          ? `?order=${start.order}`
          : "";
    return `/patient/lab-tests/labs/${labId}${query}`;
  },
  medicines: "/patient/medicines",
  prescriptions: "/patient/prescriptions",
  prescription: (prescriptionId: string) =>
    `/patient/prescriptions/${prescriptionId}`,
  // Medical certificates (RX-05) are listed on the prescriptions page.
  certificate: (certificateId: string) =>
    `/patient/certificates/${certificateId}`,
  talkToAi: "/patient/talk-to-ai",
  records: "/patient/records",
  // Filtered by record type and by the person treated (PRO-03); ids only.
  recordsFiltered: (filters: {
    type?: string | null;
    person?: string | null;
  }) => withFilters("/patient/records", filters),
  homeFor: (person: string | null) => withFilters("/patient", { person }),
  prescriptionsFor: (person: string | null) =>
    withFilters("/patient/prescriptions", { person }),
  // Opens the file on a short-lived signed link.
  recordDocument: (documentId: string) =>
    `/patient/records/documents/${documentId}`,
  settings: "/patient/settings",
  messages: "/patient/messages",
  conversation: (conversationId: string) =>
    `/patient/messages/${conversationId}`,
  consultation: (appointmentId: string) =>
    `/patient/consultation/${appointmentId}`,
} as const;

// Public browse pages and the patient page with the full feature. The proxy
// sends signed-in patients straight to theirs so they never see the guest one.
const patientRoutesByPublicPath: Record<string, string> = {
  "/find-doctor": patientRoutes.findDoctor,
  "/lab-tests": patientRoutes.bookLabTests,
  "/medicines": patientRoutes.medicines,
  "/talk-to-ai": patientRoutes.talkToAi,
};

export const publicRoutes = {
  findDoctor: "/find-doctor",
  medicines: "/medicines",
  talkToAi: "/talk-to-ai",
  labTests: "/lab-tests",
  labTest: (testId: string) => `/lab-tests/${testId}`,
  // A lab's public page: branches, accreditations, tests and prices (LAB-14).
  lab: (labId: string) => `/labs/${labId}`,
} as const;

export function getPatientRouteFor(publicPath: string): string | undefined {
  const labTest = /^\/lab-tests\/([a-z0-9-]{1,40})$/.exec(publicPath);
  if (labTest) return patientRoutes.labTest(labTest[1]);
  return patientRoutesByPublicPath[publicPath];
}

export const doctorRoutes = {
  home: "/doctor",
  appointments: "/doctor/appointments",
  patients: "/doctor/patients",
  // Everything this doctor has for one person they have seen (PRO-03).
  patientChart: (careRecipientId: string) =>
    `/doctor/patients/${careRecipientId}`,
  // The people on one account: a conversation is with the account holder.
  accountPatients: (accountId: string) =>
    `/doctor/patients?${new URLSearchParams({ account: accountId })}`,
  availability: "/doctor/availability",
  profile: "/doctor/profile",
  verification: "/doctor/verification",
  messages: "/doctor/messages",
  conversation: (conversationId: string) =>
    `/doctor/messages/${conversationId}`,
  consultation: (appointmentId: string) =>
    `/doctor/consultation/${appointmentId}`,
  prescription: (appointmentId: string) =>
    `/doctor/appointments/${appointmentId}/prescription`,
  certificate: (appointmentId: string) =>
    `/doctor/appointments/${appointmentId}/certificate`,
  notesHistory: (appointmentId: string) =>
    `/doctor/appointments/${appointmentId}/notes`,
  labOrder: (appointmentId: string) =>
    `/doctor/appointments/${appointmentId}/lab-tests`,
  // Reports from tests this doctor ordered, across visits (PRC-11).
  labResults: "/doctor/lab-results",
  labReport: (reportId: string) => `/doctor/lab-results/${reportId}`,
} as const;

export const labRoutes = {
  home: "/lab",
  verification: "/lab/verification",
  tests: "/lab/tests",
  homeCollection: "/lab/home-collection",
  bookings: "/lab/bookings",
  // The bookings list at its "In the lab" stage.
  bookingsInLab: "/lab/bookings?stage=in-lab",
  // One booking: its samples and who did each step (LAB-16).
  booking: (bookingId: string) => `/lab/bookings/${bookingId}`,
  bookingLabels: (bookingId: string) => `/lab/bookings/${bookingId}/labels`,
  // The collector's day of home visits and cash (LAB-21); today without a day.
  collections: "/lab/collections",
  collectionsOn: (day: string) => `/lab/collections?day=${day}`,
  reports: "/lab/reports",
  // Opens the report on a short-lived signed link.
  report: (reportId: string) => `/lab/reports/${reportId}`,
  profile: "/lab/profile",
  newBranch: "/lab/profile/branches/new",
  branch: (branchId: string) => `/lab/profile/branches/${branchId}`,
  staff: "/lab/staff",
  // Where someone lands once the lab has removed them.
  accessEnded: "/lab/access-ended",
} as const;

// Opened from a staff invitation email.
export const labInviteRoute = "/lab-invite";

export const adminRoutes = {
  home: "/admin",
  doctor: (doctorId: string) => `/admin/doctors/${doctorId}`,
  labs: "/admin/labs",
  lab: (labId: string) => `/admin/labs/${labId}`,
  auditLog: "/admin/audit-log",
  support: "/admin/support",
  supportTicket: (ticketId: string) => `/admin/support/${ticketId}`,
} as const;
