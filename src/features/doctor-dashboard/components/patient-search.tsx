"use client";

import { SearchIcon } from "lucide-react";
import { unstable_rethrow } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type ReactNode,
} from "react";
import { toast } from "sonner";

import { DashboardPageHeader } from "@/components/shared/dashboard-page-header";
import { PaginationButtons } from "@/components/shared/pagination-buttons";
import { Input } from "@/components/ui/input";
import { searchPatients } from "@/features/doctor-dashboard/actions/search-patients";
import { PATIENT_SEARCH_MAX_LENGTH } from "@/features/doctor-dashboard/schemas/patient-search";
import { NETWORK_ERROR_MESSAGE } from "@/lib/errors";

type PatientSearchProps = {
  description: string;
  accountId?: string;
  // The full list, shown while nothing is being searched for.
  children: ReactNode;
};

type Results = {
  query: string;
  page: number;
  panel: ReactNode;
  total: number;
  totalPages: number;
};

// The search stays in this component's memory: a patient's name must not reach
// the address bar or the browser's history (PRV-01). Leaving the page drops it.
export function PatientSearch({
  description,
  accountId,
  children,
}: PatientSearchProps) {
  const [results, setResults] = useState<Results | null>(null);
  const [pending, startTransition] = useTransition();
  // Clearing the box while a search is on its way drops that search.
  const latest = useRef(0);
  const top = useRef<HTMLParagraphElement>(null);

  // Next and Previous sit under the list, so start the new page at its top.
  // Waits for the new page to be drawn, which may be much shorter.
  useEffect(() => {
    if (results) top.current?.scrollIntoView({ block: "nearest" });
  }, [results]);

  function clear() {
    latest.current++;
    setResults(null);
  }

  function search(query: string, page: number) {
    const request = ++latest.current;
    startTransition(async () => {
      try {
        const found = await searchPatients({ query, page, accountId });
        if (request !== latest.current) return;
        if (found.error !== undefined) {
          toast.error(found.error);
          return;
        }
        setResults({ query, ...found });
      } catch (error) {
        // Lets a redirect from the action through to the router.
        unstable_rethrow(error);
        toast.error(NETWORK_ERROR_MESSAGE);
      }
    });
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = String(
      new FormData(event.currentTarget).get("query") ?? "",
    ).trim();
    if (query) search(query, 1);
    else clear();
  }

  return (
    <>
      <DashboardPageHeader
        title="Patients"
        description={description}
        actions={
          <form
            method="post"
            role="search"
            onSubmit={onSubmit}
            className="relative w-full sm:w-64"
          >
            <SearchIcon
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              type="search"
              name="query"
              aria-label="Search patients"
              placeholder="Search name, email or phone"
              autoComplete="off"
              maxLength={PATIENT_SEARCH_MAX_LENGTH}
              className="h-9 bg-card pl-9"
              onChange={(event) => {
                if (!event.target.value) clear();
              }}
            />
          </form>
        }
      />
      <p
        ref={top}
        role="status"
        className="scroll-mt-24 text-sm text-muted-foreground empty:hidden"
      >
        {pending
          ? "Searching…"
          : results &&
            `${results.total} ${results.total === 1 ? "patient" : "patients"} found`}
      </p>
      {results ? (
        <div aria-busy={pending}>
          {results.panel}
          <PaginationButtons
            page={results.page}
            totalPages={results.totalPages}
            disabled={pending}
            onPageChange={(page) => search(results.query, page)}
          />
        </div>
      ) : (
        children
      )}
    </>
  );
}
