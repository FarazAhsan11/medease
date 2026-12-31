export type Faq = {
  question: string;
  answer: string;
};

export const faqs: Faq[] = [
  {
    question: "How do I find the right doctor?",
    answer:
      "Search by name, specialty, gender and city. Every doctor listed has been checked by our team against their PMDC registration.",
  },
  {
    question: "Can I book a lab test?",
    answer:
      "Yes. Compare what verified labs charge, then book a visit to the lab, or a home collection where the lab offers it. You pay the lab in cash, and your report appears in your account.",
  },
  {
    question: "Is my medical data secure?",
    answer:
      "Your data is encrypted in transit and at rest by our database provider, video calls are encrypted between you and your doctor, and your clinical records are open only to you, the doctors you book and, for a test you book, the lab. You can also add two-factor authentication to your account.",
  },
  {
    question: "How do I pay for a consultation?",
    answer:
      "Online payment isn't available yet. Each doctor's fee is shown when you book, and you arrange payment directly with them.",
  },
];
