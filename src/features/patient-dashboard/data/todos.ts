import "server-only";

import {
  toPatientTodo,
  type PatientTodo,
  type PatientTodoRow,
} from "@/features/patient-dashboard/lib/todos";
import { createClient } from "@/lib/supabase/server";

// What the signed-in patient should do next (DASH-01), for everyone on the
// account or one person. The database checks the caller and caps the list.
export async function getPatientTodos(
  careRecipientId: string | null,
): Promise<PatientTodo[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_patient_todos", {
    p_care_recipient_id: careRecipientId,
  });
  if (error) throw new Error(`get_patient_todos: ${error.message}`);
  return ((data ?? []) as PatientTodoRow[]).map(toPatientTodo);
}
