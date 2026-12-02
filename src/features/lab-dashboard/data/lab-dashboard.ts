import type { ToggleOption } from "@/components/shared/toggle-list-card";

// Sample lab profile until LAB-14 makes the profile page real.
export type LabProfile = {
  name: string;
  registrationNumber: string;
  contactPerson: string;
  email: string;
  phone: string;
  address: string;
  hours: string;
};

export const labProfile: LabProfile = {
  name: "CityCare Diagnostics",
  registrationNumber: "LAB-48213",
  contactPerson: "Imran Qureshi",
  email: "contact@citycare.pk",
  phone: "+92 42 3577 1234",
  address: "45-B Main Boulevard, Gulberg III, Lahore",
  hours: "Mon – Sat, 7 AM – 9 PM",
};

export const labServices: ToggleOption[] = [
  {
    id: "service-home",
    label: "Home sample collection",
    description: "Patients can book a phlebotomist visit.",
    enabled: true,
  },
  {
    id: "service-online",
    label: "Online reports",
    description: "Publish results straight to patient dashboards.",
    enabled: true,
  },
  {
    id: "service-urgent",
    label: "Same-day urgent tests",
    description: "Accept bookings marked as urgent.",
    enabled: false,
  },
];
