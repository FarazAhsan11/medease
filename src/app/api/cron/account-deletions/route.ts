import { NextResponse } from "next/server";

import { accountDeletedEmail } from "@/features/account-deletion/emails/account-deletion-emails";
import { isCronAuthorized } from "@/lib/cron-auth.server";
import { sendMail } from "@/lib/mailer.server";
import { createAdminClient } from "@/lib/supabase/admin";

type DueDeletion = { user_id: string; document_paths: string[] };

const BUCKET = "patient-documents";
// Storage removes at most 1000 paths in one call.
const REMOVE_BATCH = 1000;

type Admin = ReturnType<typeof createAdminClient>;

// Every file under the patient's folder, including uploads that were never
// saved or checked (`<id>/incoming/...`). Folders come back without an id.
async function listFolder(admin: Admin, prefix: string): Promise<string[]> {
  const paths: string[] = [];
  for (let offset = 0; ; offset += REMOVE_BATCH) {
    const { data, error } = await admin.storage
      .from(BUCKET)
      .list(prefix, { limit: REMOVE_BATCH, offset });
    if (error) throw new Error(`storage list: ${error.name}`);
    for (const entry of data) {
      const path = `${prefix}/${entry.name}`;
      if (entry.id) paths.push(path);
      else paths.push(...(await listFolder(admin, path)));
    }
    if (data.length < REMOVE_BATCH) return paths;
  }
}

// Files first, then the rows that name them, then the login, then the mark. A
// failure at any step leaves the request to be claimed again within the hour,
// and every step is safe to repeat.
async function deleteAccount(
  admin: Admin,
  { user_id: userId, document_paths: recorded }: DueDeletion,
) {
  const paths = [
    ...new Set([...recorded, ...(await listFolder(admin, userId))]),
  ];
  for (let start = 0; start < paths.length; start += REMOVE_BATCH) {
    const { error } = await admin.storage
      .from(BUCKET)
      .remove(paths.slice(start, start + REMOVE_BATCH));
    if (error) throw new Error(`storage: ${error.name}`);
  }

  const purge = await admin.rpc("purge_account", { p_user_id: userId });
  if (purge.error) throw new Error(`purge: ${purge.error.message}`);
  const alreadySignedOut = purge.data === true;

  let email: string | null = null;
  if (!alreadySignedOut) {
    // Read the address before it's gone, for the last email.
    const found = await admin.auth.admin.getUserById(userId);
    if (found.error) throw new Error(`auth read: ${found.error.code}`);
    email = found.data.user?.email ?? null;

    // Soft delete keeps the auth.users row that kept records point to (a hard
    // delete would cascade through them) and removes the sign-in.
    const { error } = await admin.auth.admin.deleteUser(userId, true);
    if (error) throw new Error(`auth: ${error.code ?? error.status}`);
  }

  const done = await admin.rpc("complete_account_deletion", {
    p_user_id: userId,
  });
  if (done.error) throw new Error(`complete: ${done.error.message}`);

  if (email) {
    await sendMail({
      to: email,
      kind: "account",
      ...accountDeletedEmail(),
    }).catch(() => {});
  }
}

// Called hourly by the Supabase cron job `account-deletions`, only when a
// request is due. Answers with counts, never whose accounts they were.
export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("claim_account_deletions");
  if (error) {
    console.error("Claiming account deletions failed:", error.code);
    return NextResponse.json({ error: "claim_failed" }, { status: 500 });
  }

  const due = (data ?? []) as DueDeletion[];
  const results = await Promise.allSettled(
    due.map((deletion) => deleteAccount(admin, deletion)),
  );
  for (const result of results) {
    if (result.status === "rejected") {
      console.error(
        "An account deletion failed:",
        result.reason instanceof Error ? result.reason.message : "unknown",
      );
    }
  }
  const deleted = results.filter((r) => r.status === "fulfilled").length;

  return NextResponse.json(
    { claimed: due.length, deleted },
    { status: deleted < due.length ? 502 : 200 },
  );
}
