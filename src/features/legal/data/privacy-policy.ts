import { siteConfig } from "@/config/site";

import type { LegalDocument } from "./legal-types";

const { name } = siteConfig;

export const privacyPolicy: LegalDocument = {
  slug: "privacy",
  title: "Privacy Policy",
  summary: `What personal data ${name} holds, why we hold it, who can see it and how long we keep it.`,
  version: "1.9",
  updated: "31 December 2026",
  sections: [
    {
      title: "Who we are",
      body: [
        `${name} ("we", "us") connects patients with PMDC-registered doctors for consultations. We are responsible for the personal data held in ${name}. The doctor you consult is also responsible for the clinical record of your care.`,
      ],
    },
    {
      title: "What we collect",
      body: [
        [
          "Account details: your name, email address, phone number and role. Your password is stored only as a hash.",
          "Emergency contact: the name and phone number you choose to give us.",
          "Saved addresses: the addresses you save for home sample collection, with a landmark and the name and phone number of someone to contact there. Only you can see them.",
          "Medical profile: date of birth, gender, blood group, height, weight, allergies, long-term conditions and current medicines.",
          "Family members: the same medical profile, and their relation to you, for anyone you add to your account.",
          "Appointments: the doctor, date and time, status, the reason for the visit and any reason given for cancelling.",
          "Lab bookings: the lab, the tests or packages, the branch and day of a lab visit or the window for home collection, the collection address and contact, the name, relation, date of birth and gender of the person being tested, the price, whether it was paid in cash and when the lab recorded the payment, and each step of the booking (sample collected, processing, report ready, a new sample needed or a cancellation), with when it happened and any reason or note the lab gives, or that you give when you cancel, and each new day or window you move it to. When the lab releases the report, the PDF it uploads, with the name and qualification of the lab staff member who signed it off and when.",
          "Clinical records: prescriptions (printed with the patient's age and gender, and a child's weight, from the medical profile) and medical certificates (sick leave or fitness to resume, with the dates and any remark) your doctor issues, the visit summary your doctor writes for you (diagnosis, advice and any follow-up date), the lab tests your doctor orders (with how urgent they are and any note), whether your doctor has reviewed a report from those tests and any comment they leave on it, and the private notes your doctor keeps.",
          "Messages: what you and a doctor write to each other, and when each message was sent and read.",
          "Contact messages: if you write to us through the contact form, your name, email address, subject and message, and the reference we give you, and the replies our support team sends you. Please leave medical details out of it.",
          "AI assistant: if you use it, that you accepted its notice and how many messages you sent in the last day. What you write to the assistant and its replies are not stored.",
          "Documents you upload: the file (PDF, JPG or PNG), the name, type and date you give it, and its size. Only you can see them; doctors cannot.",
          "Medicine reminders: if you turn them on, your chosen times and time zone, and when each reminder went out.",
          "Email settings: which optional emails you have turned off.",
          'Call details: when each person joined and left a call, when a patient started waiting for the doctor, and a doctor\'s "running late" message. We do not record audio or video.',
          "Doctor and lab details: licence or registration numbers, specialty, clinic or lab address, a lab's branches with their opening hours and its accreditation numbers (shown on its public page once checked), verification documents, a doctor's signature (printed on the prescriptions they issue once we have checked it) and the outcome of our review. For lab staff who sign off reports, the name and qualification their lab enters, which are printed on each report they sign.",
          "Security details: sign-in events, two-factor settings and hashed IP addresses.",
        ],
      ],
    },
    {
      title: "How we use it",
      body: [
        [
          "To run your account and let you book, join and cancel appointments.",
          "To give your doctor what they need to care for you.",
          "To send confirmations, reminders and account notices.",
          "To check that doctors and labs are properly licensed.",
          "To keep the service secure and investigate misuse.",
          "To meet our legal duties.",
        ],
        "We do not sell personal data, show advertising or use your health data for marketing.",
      ],
    },
    {
      title: "Who can see it",
      body: [
        [
          "You, through your account.",
          "A doctor, only for patients who have an appointment with them. Their private notes are not shown to patients.",
          "A lab, only for bookings made with it: the tests, the day or window, the name, age and gender of the person being tested, the name and phone number of the account holder who booked, and whether a doctor ordered the tests (not which doctor). For home collection, also the address and the contact name and phone number there; the collector can open the address in a map app on their phone to find the way. The lab records each step of the booking, and you see what it records. If you cancel or move a booking, the lab sees the new time, or your reason and note. The lab uploads the report, and you open it in your records.",
          "The doctor who ordered your lab tests, when you book them from that order: which lab you chose, which of the ordered tests it does, the day, how far the booking has got and the report. The doctor doesn't see your address, phone number or what you paid. The report covers the whole booking, so book other tests separately if you'd rather the doctor didn't see them. The doctor can leave a comment on the report, which you see with it.",
          "Anyone holding a printed prescription, medical certificate or lab report, such as a pharmacy, an employer, a school or another doctor, by entering its code or scanning its QR code: whether it is valid, replaced or cancelled, the date, the doctor's name, specialty and PMDC number or the lab's name and who signed the report, the patient's initials, and the medicine names, the certificate's dates or the names of the tests. Not the full name, a diagnosis, a result, dosing, the remark or why it was cancelled or corrected. Only share the paper with people who need to check it.",
          "Messages, only by you and the doctor you are writing to. You can message a doctor for 7 days after a visit, and the doctor can give you longer.",
          "Our support team, in an inbox only our administrators can open, for contact form messages you send us and our replies.",
          "Our administrators, who review doctor and lab verification documents. Clinical records are not part of that work, and sensitive actions are logged.",
          "The service providers listed below, only to run the service.",
          "Authorities, when the law requires it.",
        ],
        "A verified doctor's name, specialty, fee and hours are public, so that patients can find them.",
      ],
    },
    {
      title: "Data stored outside Pakistan",
      body: [
        `${name} is not hosted in Pakistan. Your personal data, including health data, is stored and processed in the countries below. We ask for your consent to this when you sign up, and you should not use ${name} if you do not agree.`,
        {
          headers: ["Provider", "Used for", "Data it handles", "Location"],
          rows: [
            [
              "Supabase",
              "Database, sign-in, file storage, live updates, scheduled jobs",
              "All data described in this policy",
              "Seoul, South Korea",
            ],
            [
              "Vercel",
              "Hosting the website and server code",
              "Request data and the pages shown to you, and a check that sign-in, sign-up, password reset and contact forms are sent by a person",
              "Washington D.C., United States",
            ],
            [
              "Google",
              "Sending email",
              "Name, email address and the email itself",
              "United States and other countries",
            ],
            [
              "Cloudflare",
              "Helping two browsers connect for a video call, and passing the call on when they cannot connect directly",
              "IP addresses, and the encrypted video and audio of a call it passes on, which it cannot see or hear and does not keep",
              "United States and other countries",
            ],
            [
              "Vercel AI Gateway and Anthropic",
              "Running the AI assistant, only when you send it a message",
              "The messages in that conversation, under zero data retention: not kept or used for training",
              "United States",
            ],
            [
              "Sentry",
              "Telling us when something in the app breaks",
              "What failed and where in our code, and the browser version. Names, contact details, health information and IP addresses are left out",
              "Frankfurt, Germany",
            ],
            [
              "Google Maps",
              "Showing a home collection address on the collector's phone, only when they open it",
              "The collection address (street, area and city), nothing about the tests",
              "United States and other countries",
            ],
          ],
        },
        "We will update this list before a new provider receives personal data.",
      ],
    },
    {
      title: "Emails",
      body: [
        "Emails are not a private channel, so ours stay brief. They never carry your doctor's name or specialty, a reason for a visit or cancellation, a diagnosis or a medicine. They link to the app, where the details sit behind sign-in.",
        "You can turn off appointment reminder and prescription emails in your settings, and doctors can turn off booking and cancellation emails. Account, security and booking confirmation emails always go out. Every update still appears in the app.",
      ],
    },
    {
      title: "Cookies",
      body: [
        `${name} uses only the cookies it needs to work: sign-in cookies that keep you logged in, and a cookie lasting one minute that carries a short on-screen message between pages. We do not use advertising or analytics cookies.`,
      ],
    },
    {
      title: "How long we keep it",
      body: [
        {
          headers: ["Data", "Kept for", "If you delete your account"],
          rows: [
            [
              "Account, medical profile and settings",
              "While your account is open",
              "Deleted",
            ],
            [
              "Appointments, prescriptions, medical certificates, visit summaries, lab test orders, lab bookings and reports, and doctors' notes",
              "7 years after the last visit. For a minor, until they turn 25",
              "Kept, no longer linked to your identity",
            ],
            ["Documents you upload", "Until you delete them", "Deleted"],
            ["Saved addresses", "Until you delete them", "Deleted"],
            ["Messages", "2 years after the last message", "Deleted"],
            ["Contact form messages", "1 year after you send them", "Deleted"],
            [
              "Doctor and lab verification documents",
              "While the account is active, then 1 year",
              "Deleted after 1 year",
            ],
            ["Security log", "7 years", "Kept, ids only"],
            ["Record of the consents you gave", "7 years", "Kept, ids only"],
            ["Call details", "1 year", "Deleted"],
            ["Notifications and reminder log", "90 days", "Deleted"],
            ["Sign-in tokens", "30 days after they expire", "Deleted"],
          ],
        },
      ],
    },
    {
      title: "Your rights",
      body: [
        "Pakistan has not yet enacted a data protection law. We follow the principles of the proposed Personal Data Protection Bill, which treats health data as sensitive. You can:",
        [
          "Ask for a copy of your data.",
          "Correct your details in your account. To correct a clinical record, ask the doctor who wrote it.",
          "Delete your account in Settings, after cancelling any booked visits. It is deleted 14 days later, and you can cancel until then. Clinical records are kept for the period above, because doctors must be able to answer for the care they gave.",
          "Withdraw your consent. We can no longer offer consultations after that, and what was done before stays lawful.",
        ],
        "Contact us to use any of these rights. We will confirm it is you before acting.",
      ],
    },
    {
      title: "Security",
      body: [
        "Data is encrypted in transit, and database rules decide who can read each record. Doctors, labs and administrators must use two-factor sign-in, and patients can turn it on. Video calls are encrypted between the two browsers and are not recorded. They run directly between them where the networks allow it, and otherwise through a relay that cannot see or hear them.",
        "When you choose a password, we check that it has not appeared in a known data breach, using the Have I Been Pwned service. Only the first five characters of a one-way code made from the password are sent, never the password itself or anything that identifies you.",
        "No system is completely secure. If a breach puts your data at risk, we will tell you and the relevant authorities, aiming to do so within 72 hours.",
      ],
    },
    {
      title: "Children",
      body: [
        "Accounts are for adults. A parent or guardian can add a child as a family member and manages that child's data.",
      ],
    },
    {
      title: "Changes to this policy",
      body: [
        "The version and date at the top of this page show which policy applies. If a change affects your consent, we will ask you to accept the new version.",
      ],
    },
  ],
};
