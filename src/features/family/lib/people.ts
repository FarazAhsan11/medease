// The people on a patient's account (PRO-03): the holder first, then family
// members. Their records can be shown one person at a time.

import type { CareRecipientRelation } from "@/features/family/lib/relations";

export type Person = {
  id: string;
  name: string;
  relation: CareRecipientRelation;
};

// The person a `?person=` value names, or null for everyone. An id that isn't
// on the account is ignored rather than trusted.
export function findPerson(people: Person[], value: unknown) {
  return people.find((person) => person.id === value) ?? null;
}

// The records about one person, or all of them without a person.
export function aboutPerson<T extends { careRecipientId: string }>(
  items: T[],
  personId: string | null,
) {
  return personId
    ? items.filter((item) => item.careRecipientId === personId)
    : items;
}
