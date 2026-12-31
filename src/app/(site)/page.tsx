import { CtaBanner } from "@/components/shared/cta-banner";
import { FaqSection } from "@/features/home/components/faq-section";
import { Hero } from "@/features/home/components/hero";
import { SearchSection } from "@/features/home/components/search-section";
import { ServicesSection } from "@/features/home/components/services-section";
import { WhyChooseUs } from "@/features/home/components/why-choose-us";
import { isAssistantAvailable } from "@/lib/env.server";

export default function HomePage() {
  const assistantAvailable = isAssistantAvailable();

  return (
    <>
      <Hero assistantAvailable={assistantAvailable} />
      <SearchSection />
      <ServicesSection assistantAvailable={assistantAvailable} />
      <WhyChooseUs />
      <FaqSection />
      <CtaBanner
        title="Ready to see a doctor?"
        description="Find a verified specialist, pick a time that suits you and join by video."
        primary={{ label: "Find a doctor", href: "/find-doctor" }}
        secondary={{ label: "Create a free account", href: "/register" }}
      />
    </>
  );
}
