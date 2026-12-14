import "server-only";

import { cache } from "react";

import type { Person } from "@/features/family/lib/people";
import type { CareRecipientRelation } from "@/features/family/lib/relations";
import { createClient } from "@/lib/supabase/server";

type PersonRow = {
  id: string;
  relation: CareRecipientRelation;
  first_name: string;
  last_name: string;
};

// Everyone on the signed-in patient's account, the holder first. Row level
// security limits rows to their own account.
export const getPeople = cache(async (userId: string): Promise<Person[]> => {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("care_recipients")
    .select("id, relation, first_name, last_name")
    .eq("account_id", userId)
    .order("created_at", { ascending: true })
    .returns<PersonRow[]>();

  if (error) throw new Error(`care_recipients: ${error.message}`);
  return data
    .map((row) => ({
      id: row.id,
      relation: row.relation,
      name: `${row.first_name} ${row.last_name}`.trim(),
    }))
    .sort(
      (a, b) => Number(b.relation === "self") - Number(a.relation === "self"),
    );
});
